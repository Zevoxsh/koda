const { BuildQueue } = require('../queue');

describe('BuildQueue', () => {
  test('processes jobs in order', async () => {
    const queue = new BuildQueue();
    const results = [];

    queue.enqueue(async () => {
      await new Promise(r => setTimeout(r, 20));
      results.push('A');
    });
    queue.enqueue(async () => results.push('B'));

    await new Promise(r => setTimeout(r, 80));
    expect(results).toEqual(['A', 'B']);
  });

  test('does not run two jobs simultaneously', async () => {
    const queue = new BuildQueue();
    let concurrent = 0;
    let maxConcurrent = 0;

    const job = async () => {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise(r => setTimeout(r, 20));
      concurrent--;
    };

    queue.enqueue(job);
    queue.enqueue(job);
    queue.enqueue(job);

    await new Promise(r => setTimeout(r, 120));
    expect(maxConcurrent).toBe(1);
  });

  test('size reflects queued (not yet started) jobs', () => {
    const queue = new BuildQueue();
    let holdRelease;
    queue.enqueue(() => new Promise(r => { holdRelease = r; }));
    queue.enqueue(async () => {});
    queue.enqueue(async () => {});
    // first job running, two pending
    expect(queue.size).toBe(2);
    holdRelease();
  });
});
