'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');

const defaults = {
  port: 4545,
  // Keep 127.0.0.1 unless other machines must report in (see README).
  listen: '127.0.0.1',
  hubToken: '',
  claudeDir: path.join(os.homedir(), '.claude'),
  projectsDir: path.join(ROOT, '..'),
  hostName: os.hostname(),
  alerts: true,
  sound: true,
  askModel: 'sonnet',
};

const CONFIG_FILE = path.join(ROOT, 'config.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

const config = { ...defaults, ...readJson(CONFIG_FILE, {}) };
config.projectsDir = path.resolve(ROOT, config.projectsDir);

function saveConfig(patch) {
  Object.assign(config, patch);
  writeJson(CONFIG_FILE, { ...readJson(CONFIG_FILE, {}), ...patch });
}

module.exports = { ROOT, DATA, config, saveConfig, readJson, writeJson };
