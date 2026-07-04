const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');
const cors = require('cors');
const db = require('./db');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 4000;
const JWT_SECRET = 'project_tool_super_secret_key_9012';

// Middlewares
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// WebSocket client connection management
const activeConnections = new Map();

wss.on('connection', (ws) => {
  let authenticatedUserId = null;

  ws.on('message', async (messageStr) => {
    try {
      const message = JSON.parse(messageStr);
      
      if (message.type === 'auth') {
        const token = message.token;
        if (!token) {
          ws.send(JSON.stringify({ type: 'error', message: 'No token provided' }));
          return;
        }
        
        jwt.verify(token, JWT_SECRET, (err, decodedUser) => {
          if (err) {
            ws.send(JSON.stringify({ type: 'error', message: 'Authentication failed' }));
          } else {
            authenticatedUserId = decodedUser.id;
            activeConnections.set(authenticatedUserId, ws);
            ws.send(JSON.stringify({ type: 'authenticated', userId: authenticatedUserId }));
          }
        });
      }
    } catch (err) {
      console.error('WebSocket message parsing error:', err);
    }
  });

  ws.on('close', () => {
    if (authenticatedUserId && activeConnections.get(authenticatedUserId) === ws) {
      activeConnections.delete(authenticatedUserId);
    }
  });
});

// Helper: Send notification to a specific user
function sendNotification(userId, notification) {
  const ws = activeConnections.get(Number(userId));
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'notification',
      notification: {
        id: Date.now() + Math.random(),
        created_at: new Date().toISOString(),
        ...notification
      }
    }));
  }
}

// Helper: Notify all members of a project except the sender
async function notifyProjectMembers(projectId, senderId, notification) {
  const project = await db.findOne('projects', p => p.id === Number(projectId));
  if (!project) return;
  
  const membersToNotify = [project.created_by, ...(project.members || [])].filter(
    memberId => memberId !== Number(senderId)
  );

  membersToNotify.forEach(memberId => {
    sendNotification(memberId, notification);
  });
}

// Authentication Middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) return res.status(401).json({ error: 'Access token required' });
  
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

// --- API ROUTES ---

// 1. AUTHENTICATION ENDPOINTS
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, password, bio } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const existingUser = await db.findOne('users', u => u.username.toLowerCase() === username.toLowerCase());
    if (existingUser) {
      return res.status(400).json({ error: 'Username already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const avatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(username)}&background=random&color=fff&size=128`;
    
    const newUser = await db.insert('users', {
      username,
      password: hashedPassword,
      avatar,
      bio: bio || 'Welcome to my profile!'
    });

    const token = jwt.sign({ id: newUser.id, username: newUser.username }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: newUser.id, username: newUser.username, avatar: newUser.avatar, bio: newUser.bio } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const user = await db.findOne('users', u => u.username.toLowerCase() === username.toLowerCase());
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, username: user.username, avatar: user.avatar, bio: user.bio } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const user = await db.findOne('users', u => u.id === req.user.id);
    if (!user) return res.status(444).json({ error: 'User not found' });
    res.json({ id: user.id, username: user.username, avatar: user.avatar, bio: user.bio });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// User search (for project invitations)
app.get('/api/social/users', authenticateToken, async (req, res) => {
  try {
    const activeUserId = req.user.id;
    const users = await db.getCollection('users');
    const result = users
      .filter(u => u.id !== activeUserId)
      .map(u => ({
        id: u.id,
        username: u.username,
        avatar: u.avatar,
        bio: u.bio
      }));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. PROJECT MANAGEMENT ENDPOINTS
app.get('/api/projects', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const projects = await db.find('projects', p => p.created_by === userId || (p.members || []).includes(userId));
    const users = await db.getCollection('users');

    const result = projects.map(proj => {
      const creator = users.find(u => u.id === proj.created_by) || { username: 'Unknown User' };
      const memberDetails = (proj.members || []).map(mid => {
        const u = users.find(user => user.id === mid);
        return u ? { id: u.id, username: u.username, avatar: u.avatar } : null;
      }).filter(Boolean);

      return {
        id: proj.id,
        name: proj.name,
        description: proj.description,
        created_by: creator.username,
        members: memberDetails,
        created_at: proj.created_at
      };
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects', authenticateToken, async (req, res) => {
  try {
    const { name, description, members } = req.body;
    if (!name) return res.status(400).json({ error: 'Project name is required' });

    const memberIds = (members || []).map(Number).filter(id => id !== req.user.id);

    const newProject = await db.insert('projects', {
      name,
      description: description || 'No description provided.',
      created_by: req.user.id,
      members: memberIds
    });

    // Notify added members in real-time
    memberIds.forEach(memberId => {
      sendNotification(memberId, {
        type: 'project_added',
        title: 'Added to Project',
        message: `${req.user.username} added you to the project "${name}"!`,
        data: { projectId: newProject.id }
      });
    });

    res.status(201).json(newProject);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id', authenticateToken, async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const userId = req.user.id;

    const project = await db.findOne('projects', p => p.id === projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    if (project.created_by !== userId && !(project.members || []).includes(userId)) {
      return res.status(403).json({ error: 'Access denied: You are not a member of this project' });
    }

    const tasks = await db.find('tasks', t => t.project_id === projectId);
    const users = await db.getCollection('users');
    const comments = await db.getCollection('comments');

    const populatedTasks = tasks.map(task => {
      const assignee = users.find(u => u.id === task.assigned_to) || null;
      const commentCount = comments.filter(c => c.task_id === task.id).length;
      return {
        ...task,
        assignee: assignee ? { id: assignee.id, username: assignee.username, avatar: assignee.avatar } : null,
        comment_count: commentCount
      };
    });

    const memberDetails = [project.created_by, ...(project.members || [])].map(mid => {
      const u = users.find(user => user.id === mid);
      return u ? { id: u.id, username: u.username, avatar: u.avatar } : null;
    }).filter(Boolean);

    res.json({
      id: project.id,
      name: project.name,
      description: project.description,
      members: memberDetails,
      tasks: populatedTasks
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/tasks', authenticateToken, async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const userId = req.user.id;
    const { title, description, assigned_to, priority, due_date } = req.body;

    if (!title) return res.status(400).json({ error: 'Task title is required' });

    const project = await db.findOne('projects', p => p.id === projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    if (project.created_by !== userId && !(project.members || []).includes(userId)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const assigneeId = assigned_to ? Number(assigned_to) : null;

    const newTask = await db.insert('tasks', {
      project_id: projectId,
      title,
      description: description || '',
      column: 'todo',
      assigned_to: assigneeId,
      priority: priority || 'medium',
      due_date: due_date || null
    });

    // Notify project members about the new task
    await notifyProjectMembers(projectId, userId, {
      type: 'task_created',
      title: 'New Task Created',
      message: `${req.user.username} created task "${title}" in "${project.name}"`,
      data: { projectId }
    });

    // Specifically notify assignee if assigned to someone else
    if (assigneeId && assigneeId !== userId) {
      sendNotification(assigneeId, {
        type: 'task_assigned',
        title: 'Task Assigned',
        message: `${req.user.username} assigned the task "${title}" to you in "${project.name}"`,
        data: { projectId }
      });
    }

    res.status(201).json(newTask);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/tasks/:id', authenticateToken, async (req, res) => {
  try {
    const taskId = Number(req.params.id);
    const userId = req.user.id;
    const { title, description, column, assigned_to, priority, due_date } = req.body;

    const task = await db.findOne('tasks', t => t.id === taskId);
    if (!task) return res.status(404).json({ error: 'Task not found' });

    const project = await db.findOne('projects', p => p.id === task.project_id);
    if (!project) return res.status(404).json({ error: 'Project context not found' });

    if (project.created_by !== userId && !(project.members || []).includes(userId)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const previousAssignee = task.assigned_to;
    const updates = {};
    if (title !== undefined) updates.title = title;
    if (description !== undefined) updates.description = description;
    if (column !== undefined) updates.column = column;
    if (assigned_to !== undefined) updates.assigned_to = assigned_to ? Number(assigned_to) : null;
    if (priority !== undefined) updates.priority = priority;
    if (due_date !== undefined) updates.due_date = due_date;

    const updatedTask = await db.update('tasks', taskId, updates);

    // Notify project members about task update
    let message = `${req.user.username} updated task "${task.title}"`;
    if (column && column !== task.column) {
      const colLabels = { todo: 'To Do', in_progress: 'In Progress', review: 'Review', done: 'Done' };
      message = `${req.user.username} moved task "${task.title}" to "${colLabels[column]}"`;
    }
    
    await notifyProjectMembers(task.project_id, userId, {
      type: 'task_updated',
      title: 'Task Updated',
      message,
      data: { projectId: task.project_id }
    });

    if (updates.assigned_to && updates.assigned_to !== previousAssignee && updates.assigned_to !== userId) {
      sendNotification(updates.assigned_to, {
        type: 'task_assigned',
        title: 'Task Assigned',
        message: `${req.user.username} assigned the task "${updatedTask.title}" to you in "${project.name}"`,
        data: { projectId: task.project_id }
      });
    }

    res.json(updatedTask);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/tasks/:id', authenticateToken, async (req, res) => {
  try {
    const taskId = Number(req.params.id);
    const userId = req.user.id;

    const task = await db.findOne('tasks', t => t.id === taskId);
    if (!task) return res.status(404).json({ error: 'Task not found' });

    const project = await db.findOne('projects', p => p.id === task.project_id);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    if (project.created_by !== userId && !(project.members || []).includes(userId)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const comments = await db.find('comments', c => c.task_id === taskId);
    const users = await db.getCollection('users');

    const assignee = users.find(u => u.id === task.assigned_to) || null;
    const populatedComments = comments.map(comment => {
      const author = users.find(u => u.id === comment.user_id) || { username: 'Unknown User', avatar: '' };
      return {
        id: comment.id,
        content: comment.content,
        created_at: comment.created_at,
        user: { id: author.id, username: author.username, avatar: author.avatar }
      };
    }).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

    res.json({
      ...task,
      assignee: assignee ? { id: assignee.id, username: assignee.username, avatar: assignee.avatar } : null,
      comments: populatedComments
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tasks/:id/comment', authenticateToken, async (req, res) => {
  try {
    const taskId = Number(req.params.id);
    const userId = req.user.id;
    const { content } = req.body;

    if (!content) return res.status(400).json({ error: 'Comment content is required' });

    const task = await db.findOne('tasks', t => t.id === taskId);
    if (!task) return res.status(444).json({ error: 'Task not found' });

    const project = await db.findOne('projects', p => p.id === task.project_id);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    if (project.created_by !== userId && !(project.members || []).includes(userId)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const comment = await db.insert('comments', {
      task_id: taskId,
      user_id: userId,
      content
    });

    await notifyProjectMembers(task.project_id, userId, {
      type: 'task_comment',
      title: 'New Task Comment',
      message: `${req.user.username} commented on task "${task.title}": "${content.substring(0, 30)}..."`,
      data: { projectId: task.project_id }
    });

    const author = await db.findOne('users', u => u.id === userId);
    res.status(201).json({
      id: comment.id,
      content: comment.content,
      created_at: comment.created_at,
      user: { id: author.id, username: author.username, avatar: author.avatar }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Start HTTP + WS Server
server.listen(PORT, () => {
  console.log(`Project Management Tool server is running at http://localhost:${PORT}`);
});
