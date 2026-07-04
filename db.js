const fs = require('fs').promises;
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');

const defaultData = {
  users: [],
  projects: [],
  tasks: [],
  comments: []
};

async function initDB() {
  try {
    await fs.mkdir(path.dirname(DB_PATH), { recursive: true });
    try {
      await fs.access(DB_PATH);
    } catch {
      await fs.writeFile(DB_PATH, JSON.stringify(defaultData, null, 2), 'utf-8');
    }
  } catch (err) {
    console.error('Failed to initialize database folder:', err);
  }
}

async function readDB() {
  await initDB();
  try {
    const data = await fs.readFile(DB_PATH, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    console.error('Error reading database file, returning default:', err);
    return defaultData;
  }
}

async function writeDB(data) {
  try {
    await fs.writeFile(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error writing to database file:', err);
  }
}

const db = {
  async getCollection(collectionName) {
    const data = await readDB();
    return data[collectionName] || [];
  },

  async insert(collectionName, record) {
    const data = await readDB();
    if (!data[collectionName]) {
      data[collectionName] = [];
    }
    const collection = data[collectionName];
    
    // Auto-increment ID
    const maxId = collection.reduce((max, item) => (item.id > max ? item.id : max), 0);
    const newRecord = {
      id: maxId + 1,
      ...record,
      created_at: new Date().toISOString()
    };
    
    collection.push(newRecord);
    await writeDB(data);
    return newRecord;
  },

  async find(collectionName, queryFn) {
    const collection = await this.getCollection(collectionName);
    if (!queryFn) return collection;
    return collection.filter(queryFn);
  },

  async findOne(collectionName, queryFn) {
    const collection = await this.getCollection(collectionName);
    return collection.find(queryFn);
  },

  async update(collectionName, id, updates) {
    const data = await readDB();
    const collection = data[collectionName] || [];
    const index = collection.findIndex(item => item.id === Number(id));
    if (index === -1) return null;
    
    collection[index] = {
      ...collection[index],
      ...updates,
      updated_at: new Date().toISOString()
    };
    await writeDB(data);
    return collection[index];
  },

  async delete(collectionName, id) {
    const data = await readDB();
    const collection = data[collectionName] || [];
    const index = collection.findIndex(item => item.id === Number(id));
    if (index === -1) return false;
    
    collection.splice(index, 1);
    await writeDB(data);
    return true;
  }
};

module.exports = db;
