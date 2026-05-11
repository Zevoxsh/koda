class BuildQueue {
  constructor() {
    this._pending = [];
    this._running = false;
  }

  enqueue(job) {
    this._pending.push(job);
    if (!this._running) this._drain();
  }

  async _drain() {
    this._running = true;
    while (this._pending.length > 0) {
      const job = this._pending.shift();
      try {
        await job();
      } catch (err) {
        console.error('[BuildQueue] job error:', err.message);
      }
    }
    this._running = false;
  }

  get size() {
    return this._pending.length;
  }
}

const globalQueue = new BuildQueue();

function enqueueDeployment(project, deploymentId) {
  const { deploy } = require('./runner');
  globalQueue.enqueue(() => deploy(project, deploymentId));
}

module.exports = { BuildQueue, enqueueDeployment };
