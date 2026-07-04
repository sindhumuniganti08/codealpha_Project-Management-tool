// App State
let currentUser = null;
let token = null;
let activeView = 'projects';
let activeProject = null;
let activeTask = null;
let ws = null;
let notifications = [];

// Initialization
document.addEventListener('DOMContentLoaded', () => {
  checkAuth();
  // Close notification dropdown when clicking outside
  document.addEventListener('click', (e) => {
    const notifBtn = document.getElementById('notif-btn');
    const notifDropdown = document.getElementById('notif-dropdown');
    if (notifBtn && notifDropdown && !notifBtn.contains(e.target) && !notifDropdown.contains(e.target)) {
      notifDropdown.classList.add('hidden');
    }
  });
});

// --- AUTHENTICATION FUNCTIONS ---
function checkAuth() {
  token = localStorage.getItem('token');
  if (token) {
    fetch('/api/auth/me', {
      headers: { 'Authorization': `Bearer ${token}` }
    })
    .then(res => {
      if (!res.ok) throw new Error('Session expired');
      return res.json();
    })
    .then(user => {
      currentUser = user;
      setupUserSession();
    })
    .catch(err => {
      console.warn(err);
      handleLogout();
    });
  } else {
    showAuthScreen(true);
  }
}

function showAuthScreen(show) {
  const authScreen = document.getElementById('auth-screen');
  const appDashboard = document.getElementById('app-dashboard');
  if (show) {
    authScreen.classList.remove('hidden');
    appDashboard.classList.add('hidden');
  } else {
    authScreen.classList.add('hidden');
    appDashboard.classList.remove('hidden');
  }
}

function switchAuthTab(tab) {
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const tabLogin = document.getElementById('tab-login');
  const tabRegister = document.getElementById('tab-register');
  const authError = document.getElementById('auth-error');

  authError.classList.add('hidden');

  if (tab === 'login') {
    loginForm.classList.remove('hidden');
    registerForm.classList.add('hidden');
    tabLogin.classList.add('active');
    tabRegister.classList.remove('active');
  } else {
    loginForm.classList.add('hidden');
    registerForm.classList.remove('hidden');
    tabLogin.classList.remove('active');
    tabRegister.classList.add('active');
  }
}

function handleAuthSubmit(event, action) {
  event.preventDefault();
  const authError = document.getElementById('auth-error');
  authError.classList.add('hidden');

  let body = {};
  let endpoint = '';

  if (action === 'login') {
    body = {
      username: document.getElementById('login-username').value,
      password: document.getElementById('login-password').value
    };
    endpoint = '/api/auth/login';
  } else {
    body = {
      username: document.getElementById('register-username').value,
      password: document.getElementById('register-password').value,
      bio: document.getElementById('register-bio').value
    };
    endpoint = '/api/auth/register';
  }

  fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  .then(res => {
    if (!res.ok) {
      return res.json().then(data => { throw new Error(data.error || 'Auth failed'); });
    }
    return res.json();
  })
  .then(data => {
    localStorage.setItem('token', data.token);
    token = data.token;
    currentUser = data.user;
    
    // Clear forms
    document.getElementById('login-form').reset();
    document.getElementById('register-form').reset();
    
    setupUserSession();
    showToast('Welcome!', `Logged in successfully as ${currentUser.username}`, 'success');
  })
  .catch(err => {
    authError.textContent = err.message;
    authError.classList.remove('hidden');
  });
}

function setupUserSession() {
  showAuthScreen(false);
  
  // Set UI profiles
  document.getElementById('sidebar-user-avatar').src = currentUser.avatar;
  document.getElementById('sidebar-user-name').textContent = currentUser.username;

  // Setup WebSockets and Load Projects
  connectWebSocket();
  navigateTo('projects');
}

function handleLogout() {
  localStorage.removeItem('token');
  currentUser = null;
  token = null;
  if (ws) {
    ws.close();
    ws = null;
  }
  showAuthScreen(true);
}

// --- WEBSOCKETS REAL-TIME NOTIFICATIONS ---
function connectWebSocket() {
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${wsProtocol}//${window.location.host}`;
  
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    // Authenticate WS session
    ws.send(JSON.stringify({ type: 'auth', token }));
  };

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === 'notification') {
        handleIncomingNotification(data.notification);
      }
    } catch (err) {
      console.error('Error handling WebSocket message:', err);
    }
  };

  ws.onclose = () => {
    console.log('WebSocket connection closed. Retrying in 5 seconds...');
    if (currentUser) {
      setTimeout(connectWebSocket, 5000);
    }
  };
}

function handleIncomingNotification(notif) {
  notifications.unshift(notif);
  updateNotificationsUI();
  
  // Show toaster alert
  showToast(notif.title, notif.message, 'info');

  // Dynamically refresh active page context if it relates to project/boards
  if (activeView === 'projects' || (activeView === 'board' && activeProject)) {
    if (notif.type.startsWith('task_') || notif.type === 'project_added') {
      if (activeView === 'board') {
        loadProjectBoard(activeProject.id);
      } else {
        loadProjects();
      }
    }
  }
}

function updateNotificationsUI() {
  const notifBadge = document.getElementById('notif-badge');
  const notifList = document.getElementById('notif-list');

  const unreadCount = notifications.length;
  if (unreadCount > 0) {
    notifBadge.textContent = unreadCount;
    notifBadge.classList.remove('hidden');
  } else {
    notifBadge.classList.add('hidden');
  }

  if (notifications.length === 0) {
    notifList.innerHTML = '<div class="notif-placeholder">No new notifications</div>';
    return;
  }

  notifList.innerHTML = notifications.map(n => `
    <div class="notif-item">
      <span class="notif-title">${escapeHTML(n.title)}</span>
      <span class="notif-text">${escapeHTML(n.message)}</span>
      <span class="notif-time">${new Date(n.created_at).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
    </div>
  `).join('');
}

function toggleNotifications() {
  const notifDropdown = document.getElementById('notif-dropdown');
  notifDropdown.classList.toggle('hidden');
}

function clearNotifications() {
  notifications = [];
  updateNotificationsUI();
}

// Toast notification helper
function showToast(title, message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <div class="toast-header-info">
      <span class="toast-title">${escapeHTML(title)}</span>
      <button class="toast-close" onclick="this.parentElement.parentElement.remove()">&times;</button>
    </div>
    <span class="toast-message">${escapeHTML(message)}</span>
  `;
  container.appendChild(toast);
  
  setTimeout(() => {
    toast.remove();
  }, 5000);
}

// --- CORE NAVIGATION ---
function navigateTo(viewId) {
  activeView = viewId;
  
  // Hide all sections
  document.querySelectorAll('.view-section').forEach(section => {
    section.classList.add('hidden');
  });

  // Remove active navigation class
  document.querySelectorAll('.menu-item').forEach(item => {
    item.classList.remove('active');
  });

  const viewTitle = document.getElementById('view-title');

  switch (viewId) {
    case 'projects':
      document.getElementById('view-projects').classList.remove('hidden');
      document.getElementById('nav-projects').classList.add('active');
      viewTitle.textContent = 'Project Boards';
      loadProjects();
      break;
    case 'board':
      document.getElementById('view-board').classList.remove('hidden');
      document.getElementById('nav-projects').classList.add('active');
      viewTitle.textContent = 'Project Kanban';
      break;
  }
}

// --- TASK 3: PROJECT MANAGEMENT TOOL FUNCTIONS ---
function loadProjects() {
  const grid = document.getElementById('projects-list-grid');
  grid.innerHTML = '<div class="loader">Fetching projects and sprint boards...</div>';

  fetch('/api/projects', {
    headers: { 'Authorization': `Bearer ${token}` }
  })
  .then(res => res.json())
  .then(projects => {
    populateProjectMembersCheckboxList();

    if (projects.length === 0) {
      grid.innerHTML = '<div class="loader">No board workspaces yet. Tap button above to build one.</div>';
      return;
    }

    grid.innerHTML = projects.map(p => {
      const avatars = p.members.map(m => `<img src="${m.avatar}" class="avatar-group-item" title="${escapeHTML(m.username)}">`).join('');
      return `
        <div class="project-card glass-panel" onclick="loadProjectBoard(${p.id})">
          <div class="project-card-top">
            <h3>${escapeHTML(p.name)}</h3>
            <p>${escapeHTML(p.description)}</p>
          </div>
          <div class="project-card-bottom">
            <span class="project-owner">Owner: ${escapeHTML(p.created_by)}</span>
            <div class="avatar-group">
              ${avatars}
            </div>
          </div>
        </div>
      `;
    }).join('');
  })
  .catch(err => {
    grid.innerHTML = `<div class="loader">Failed to load projects: ${err.message}</div>`;
  });
}

function populateProjectMembersCheckboxList() {
  const selector = document.getElementById('project-members-selector');
  fetch('/api/social/users', {
    headers: { 'Authorization': `Bearer ${token}` }
  })
  .then(res => res.json())
  .then(users => {
    if (users.length === 0) {
      selector.innerHTML = '<span class="text-small" style="color:var(--text-muted)">No other users registered yet.</span>';
      return;
    }

    selector.innerHTML = users.map(u => `
      <label class="member-select-item">
        <input type="checkbox" name="project-members" value="${u.id}">
        <img src="${u.avatar}" class="avatar-small" style="width:24px;height:24px;">
        <span>${escapeHTML(u.username)}</span>
      </label>
    `).join('');
  });
}

function handleCreateProject(event) {
  event.preventDefault();
  const name = document.getElementById('project-name').value.trim();
  const description = document.getElementById('project-desc').value.trim();
  
  const checkboxes = document.querySelectorAll('input[name="project-members"]:checked');
  const members = Array.from(checkboxes).map(cb => Number(cb.value));

  fetch('/api/projects', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ name, description, members })
  })
  .then(res => {
    if (!res.ok) throw new Error('Create project failed');
    return res.json();
  })
  .then(project => {
    closeModal('modal-create-project');
    document.getElementById('create-project-form').reset();
    loadProjects();
    showToast('Success', 'Kanban Board workspace built!', 'success');
  })
  .catch(err => showToast('Error', err.message, 'danger'));
}

function loadProjectBoard(projectId) {
  navigateTo('board');
  
  // Set placeholders
  document.getElementById('tasks-todo').innerHTML = '';
  document.getElementById('tasks-in_progress').innerHTML = '';
  document.getElementById('tasks-review').innerHTML = '';
  document.getElementById('tasks-done').innerHTML = '';

  fetch(`/api/projects/${projectId}`, {
    headers: { 'Authorization': `Bearer ${token}` }
  })
  .then(res => {
    if (!res.ok) throw new Error('Access denied or board not found');
    return res.json();
  })
  .then(project => {
    activeProject = project;
    
    // Set board headers
    document.getElementById('board-name').textContent = project.name;
    document.getElementById('board-desc').textContent = project.description;

    // Populate board members avatars
    const avatars = project.members.map(m => `
      <img src="${m.avatar}" class="board-member-avatar" title="${escapeHTML(m.username)}">
    `).join('');
    document.getElementById('board-members-avatars').innerHTML = avatars;

    // Distribute tasks across columns
    const columns = {
      todo: [],
      in_progress: [],
      review: [],
      done: []
    };

    project.tasks.forEach(task => {
      if (columns[task.column] !== undefined) {
        columns[task.column].push(task);
      }
    });

    // Render task cards in each container
    Object.keys(columns).forEach(col => {
      const container = document.getElementById(`tasks-${col}`);
      const countLabel = document.getElementById(`count-${col}`);
      const colTasks = columns[col];
      
      countLabel.textContent = colTasks.length;

      if (colTasks.length === 0) {
        container.innerHTML = '';
        return;
      }

      container.innerHTML = colTasks.map(task => {
        const assigneeAvatar = task.assignee 
          ? `<img src="${task.assignee.avatar}" class="task-assignee-avatar" title="Assigned to ${escapeHTML(task.assignee.username)}">` 
          : '<div class="task-assignee-avatar" title="Unassigned" style="border: 1px dashed var(--border-color)"></div>';
        
        const dateTag = task.due_date 
          ? `<span class="task-due"><svg class="icon" viewBox="0 0 24 24" style="width:12px;height:12px;"><path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10zm-5-7H7v-2h7v2z"/></svg> ${formatSimpleDate(task.due_date)}</span>` 
          : '';

        return `
          <div class="task-card" draggable="true" ondragstart="handleTaskDragStart(event, ${task.id})" onclick="openTaskDetails(event, ${task.id})">
            <div class="task-card-header">
              <span class="priority-tag priority-${task.priority}">${task.priority}</span>
            </div>
            <h5>${escapeHTML(task.title)}</h5>
            <p class="task-card-desc">${escapeHTML(task.description || 'No description.')}</p>
            <div class="task-card-footer">
              ${dateTag}
              <div class="task-card-meta">
                <span class="comments-count-icon">
                  <svg class="icon" viewBox="0 0 24 24" style="width:12px;height:12px;"><path d="M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18z"/></svg>
                  ${task.comment_count}
                </span>
                ${assigneeAvatar}
              </div>
            </div>
          </div>
        `;
      }).join('');
    });
  })
  .catch(err => {
    showToast('Access Error', err.message, 'danger');
    navigateTo('projects');
  });
}

function openAddTaskModal() {
  if (!activeProject) return;
  
  // Populate assignees selector
  const assigneeSelect = document.getElementById('task-assignee');
  assigneeSelect.innerHTML = '<option value="">Unassigned</option>' + activeProject.members.map(m => `
    <option value="${m.id}">${escapeHTML(m.username)}</option>
  `).join('');

  openModal('modal-create-task');
}

function handleCreateTask(event) {
  event.preventDefault();
  if (!activeProject) return;

  const title = document.getElementById('task-title').value.trim();
  const description = document.getElementById('task-desc').value.trim();
  const assigned_to = document.getElementById('task-assignee').value;
  const priority = document.getElementById('task-priority').value;
  const due_date = document.getElementById('task-due-date').value;

  fetch(`/api/projects/${activeProject.id}/tasks`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ title, description, assigned_to, priority, due_date })
  })
  .then(res => {
    if (!res.ok) throw new Error('Create task failed');
    return res.json();
  })
  .then(() => {
    closeModal('modal-create-task');
    document.getElementById('create-task-form').reset();
    loadProjectBoard(activeProject.id);
  })
  .catch(err => showToast('Error', err.message, 'danger'));
}

// Kanban Drag & Drop Mechanics
function handleTaskDragStart(event, taskId) {
  event.dataTransfer.setData('text/plain', taskId);
  event.currentTarget.classList.add('dragging');
  
  const target = event.currentTarget;
  setTimeout(() => target.classList.remove('dragging'), 0);
}

function allowTaskDragOver(event) {
  event.preventDefault();
}

function handleTaskDrop(event, targetColumn) {
  event.preventDefault();
  const taskId = Number(event.dataTransfer.getData('text/plain'));
  if (!taskId) return;

  fetch(`/api/tasks/${taskId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ column: targetColumn })
  })
  .then(res => {
    if (!res.ok) throw new Error('Failed to update task column position');
    return res.json();
  })
  .then(() => {
    loadProjectBoard(activeProject.id);
  })
  .catch(err => {
    showToast('Drag Error', err.message, 'danger');
    loadProjectBoard(activeProject.id);
  });
}

// Detailed Trello-style Task Comments Card Modal
function openTaskDetails(event, taskId) {
  // Prevent dragging trigger or modal double-pops
  if (event) event.stopPropagation();

  fetch(`/api/tasks/${taskId}`, {
    headers: { 'Authorization': `Bearer ${token}` }
  })
  .then(res => {
    if (!res.ok) throw new Error('Failed to get task details');
    return res.json();
  })
  .then(task => {
    activeTask = task;
    
    document.getElementById('detail-task-title').textContent = task.title;
    document.getElementById('detail-task-desc').value = task.description || '';
    
    document.getElementById('detail-task-column').value = task.column;
    document.getElementById('detail-task-priority').value = task.priority;
    document.getElementById('detail-task-due-date').value = task.due_date ? task.due_date.split('T')[0] : '';

    const selectAssignee = document.getElementById('detail-task-assignee');
    selectAssignee.innerHTML = '<option value="">Unassigned</option>' + activeProject.members.map(m => `
      <option value="${m.id}">${escapeHTML(m.username)}</option>
    `).join('');
    
    selectAssignee.value = task.assigned_to || '';

    // Load comments
    renderTaskComments(task.comments);

    openModal('modal-task-details');
  })
  .catch(err => showToast('Error', err.message, 'danger'));
}

function renderTaskComments(comments) {
  const commentsList = document.getElementById('task-comments-list');
  if (!comments || comments.length === 0) {
    commentsList.innerHTML = '<span class="text-small" style="color:var(--text-muted);display:block;text-align:center;padding:20px;">No comments inside this card yet.</span>';
    return;
  }

  commentsList.innerHTML = comments.map(c => `
    <div class="comment-item">
      <img src="${c.user.avatar}" alt="Avatar" class="avatar-small" style="width:24px;height:24px;">
      <div class="comment-right">
        <span class="comment-user">${escapeHTML(c.user.username)}</span>
        <span class="comment-content">${escapeHTML(c.content)}</span>
        <span class="comment-date">${formatRelativeTime(c.created_at)}</span>
      </div>
    </div>
  `).join('');
  
  commentsList.scrollTop = commentsList.scrollHeight;
}

function updateTaskMetadata(field, value) {
  if (!activeTask) return;

  const body = {};
  body[field] = value === '' ? null : value;

  fetch(`/api/tasks/${activeTask.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify(body)
  })
  .then(res => {
    if (!res.ok) throw new Error('Failed to update task property');
    return res.json();
  })
  .then(() => {
    loadProjectBoard(activeProject.id);
  })
  .catch(err => showToast('Error', err.message, 'danger'));
}

function handleAddTaskComment(event) {
  event.preventDefault();
  if (!activeTask) return;

  const commentInput = document.getElementById('task-new-comment');
  const content = commentInput.value.trim();
  if (!content) return;

  fetch(`/api/tasks/${activeTask.id}/comment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ content })
  })
  .then(res => {
    if (!res.ok) throw new Error('Comment failed');
    return res.json();
  })
  .then(comment => {
    commentInput.value = '';
    if (!activeTask.comments) activeTask.comments = [];
    activeTask.comments.push(comment);
    renderTaskComments(activeTask.comments);
    loadProjectBoard(activeProject.id);
  })
  .catch(err => showToast('Error', err.message, 'danger'));
}

// --- HELPER UTILITIES ---
// Modal helpers
function openModal(modalId) {
  document.getElementById(modalId).classList.remove('hidden');
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.add('hidden');
}

function escapeHTML(str) {
  if (!str) return '';
  return str.replace(/[&<>'"]/g, 
    tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag)
  );
}

function formatRelativeTime(dateString) {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now - date;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHr / 24);

  if (diffSec < 60) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  if (diffDays === 1) return 'Yesterday';
  return date.toLocaleDateString();
}

function formatSimpleDate(dateString) {
  if (!dateString) return '';
  const date = new Date(dateString);
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
