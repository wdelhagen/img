/**
 * Complete test suite for InterruptibleAsyncGenerator
 *
 * Tests whether a wrapper around a native async generator can provide
 * immediate queue draining by calling abort() before delegating to
 * return()/throw() methods.
 */

import * as fs from 'fs';
import * as path from 'path';

const outputDir = path.join(__dirname, 'output');
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
const logFile = path.join(outputDir, `complete-test-${timestamp}.log`);
const logStream = fs.createWriteStream(logFile, { flags: 'a' });

function log(message: string) {
  const now = Date.now();
  const timestamped = `[T+${now - startTime}ms] ${message}`;
  console.log(timestamped);
  logStream.write(timestamped + '\n');
}

let startTime: number;
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Reusable interruptible generator class
class InterruptibleAsyncGenerator<T> {
  private blockingPromise!: Promise<any>;
  private resolveBlockingPromise: (value?: any) => void = () => {};
  private producerValuesQueue: T[] = [];
  private isStopped: boolean = false;
  private nativeGenerator: AsyncGenerator<T | string>;
  private generatorCreated: boolean = false;
  private disposing: boolean = false;

  constructor() {
    log('[Gen] New InterruptibleAsyncGenerator instance created');
    this.resetBlockingPromise();
    this.nativeGenerator = this.generatorImpl();
    this.generatorCreated = true;
  }

  private resetBlockingPromise() {
    this.blockingPromise = new Promise(resolve => {
      this.resolveBlockingPromise = resolve;
    });
  }

  public unblockAndQueue(values: T[]) {
    this.producerValuesQueue.push(...values);
    this.resolveBlockingPromise('DATA_AVAILABLE');
    this.resetBlockingPromise();
  }

  private triggerDispose(reason?: unknown) {
    this.dispose().catch(err => {
      log(`Error during dispose(): ${err}`);
    });
  }

  public async dispose(reason?: unknown) {
    log(`  [Gen] dispose(${reason !== undefined ? JSON.stringify(reason) : ''}) called`);

    // Set state and wake generator
    this.isStopped = true;
    this.resolveBlockingPromise('GENERATOR_ABORTED');

    // If generator exists, await its completion
    if (this.generatorCreated) {
      await this.nativeGenerator.return(reason);
    }

    log('  [Gen] dispose() completed');
  }

  public clearBuffer(): T[] {
    const cleared = [...this.producerValuesQueue];
    this.producerValuesQueue = [];
    return cleared;
  }

  private async *generatorImpl() {
    try {
      while (!this.isStopped) {
        if (this.producerValuesQueue.length > 0) {
          const value = this.producerValuesQueue.shift()!;
          yield value;
        } else {
          await this.blockingPromise;
        }
      }
    } catch (error) {
      log(`  [Gen] Error occurred: ${error}`);
    } finally {
      log('  [Gen] Finally block executed - calling dispose()');
      this.triggerDispose()
    }
  }

  public [Symbol.asyncIterator]() {
    return {
      next: () => this.nativeGenerator.next(),
      return: async (value?: any) => {
        log(`  [Gen] return(${value !== undefined ? JSON.stringify(value) : ''}) called on wrapper`);
        this.triggerDispose(value);
        return { done: true, value };
      },
      throw: async (err?: any) => {
        log(`  [Gen] throw(${err?.message || err}) called on wrapper`);
        this.triggerDispose(err);
        throw err;
      }
    };
  }
}

async function runTests() {
  startTime = Date.now();

  log('='.repeat(80));
  log('INTERRUPTIBLE ASYNC GENERATOR COMPLETE TEST SUITE');
  log('='.repeat(80));
  log(`Output file: ${logFile}`);
  log('');

  // ============================================================================
  log('='.repeat(80));
  log('TEST 1: return() immediate return values');
  log('='.repeat(80));

  await (async function test1() {
    log('[Test 1a] Active state');
    const gen1a = new InterruptibleAsyncGenerator<number>();
    const iter1a = gen1a[Symbol.asyncIterator]();

    const result1a = await iter1a.return("VALUE");
    log(`[Test 1a] return("VALUE") returned: ${JSON.stringify(result1a)}`);
    log(`[Test 1a] Expected: {done: true, value: "VALUE"}`);
    log(`[Test 1a] ${result1a.done === true && result1a.value === "VALUE" ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 1b] Aborted state');
    const gen1b = new InterruptibleAsyncGenerator<number>();
    const iter1b = gen1b[Symbol.asyncIterator]();

    const result1bFirst = await iter1b.return("FIRST");
    log(`[Test 1b] First return("FIRST") returned: ${JSON.stringify(result1bFirst)}`);
    const result1bSecond = await iter1b.return("SECOND");
    log(`[Test 1b] Second return("SECOND") returned: ${JSON.stringify(result1bSecond)}`);
    log(`[Test 1b] Expected second call: {done: true, value: "SECOND"}`);
    log(`[Test 1b] ${result1bSecond.done === true && result1bSecond.value === "SECOND" ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 1c] Terminated state');
    const gen1c = new InterruptibleAsyncGenerator<number>();
    const iter1c = gen1c[Symbol.asyncIterator]();

    let threw1c = false;
    try {
      await iter1c.throw(new Error("ERROR"));
    } catch (e: any) {
      threw1c = true;
      log(`[Test 1c] throw(ERROR) rejected with: ${e.message}`);
    }
    log(`[Test 1c] throw() rejected: ${threw1c ? "yes" : "no"}`);

    const result1c = await iter1c.return("VALUE");
    log(`[Test 1c] return("VALUE") after terminated returned: ${JSON.stringify(result1c)}`);
    log(`[Test 1c] Expected: {done: true, value: "VALUE"}`);
    log(`[Test 1c] ${result1c.done === true && result1c.value === "VALUE" ? "✅ PASS" : "❌ FAIL"}`);
    log('');
  })();

  // ============================================================================
  log('='.repeat(80));
  log('TEST 2: return() with pending next() calls');
  log('='.repeat(80));

  await (async function test2() {
    const genInstance = new InterruptibleAsyncGenerator<number>();
    const generator = genInstance[Symbol.asyncIterator]();

    log('[Test 2] Step 1: Add initial values [1, 2, 3, 4, 5]');
    genInstance.unblockAndQueue([1, 2, 3, 4, 5]);

    log('[Test 2] Step 2: Consume all 5 values');
    for (let i = 0; i < 5; i++) {
      const result = await generator.next();
      log(`[Test 2] Consumed value ${result.value}`);
    }
    log('[Test 2] Generator now blocked (buffer empty)');
    log('');

    log('[Test 2] Step 3: Queue 2 next() calls');
    const call1 = generator.next();
    const call2 = generator.next();
    log('[Test 2] 2 next() calls queued');
    log('');

    log('[Test 2] Step 4: Add values [6, 7] to unblock');
    genInstance.unblockAndQueue([6, 7]);

    log('[Test 2] Step 5: Wait 50ms and verify calls resolve with values 6, 7');
    await delay(50);
    const result1 = await call1;
    const result2 = await call2;
    log(`[Test 2] Call 1 received: ${result1.value}, expected: 6`);
    log(`[Test 2] Call 2 received: ${result2.value}, expected: 7`);
    log(`[Test 2] Pause/restart: ${result1.value === 6 && result2.value === 7 ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 2] Step 6: Generator now blocked again');
    log('[Test 2] Step 7: Queue 5 next() calls');
    const pending: Promise<any>[] = [];
    for (let i = 0; i < 5; i++) {
      pending.push(generator.next());
    }
    log('[Test 2] 5 next() calls queued');
    log('');

    log('[Test 2] Step 8: Call return("VALUE")');
    const returnResult = await generator.return("VALUE");
    log(`[Test 2] return("VALUE") returned: ${JSON.stringify(returnResult)}`);
    log(`[Test 2] Expected: {done: true, value: "VALUE"}`);
    log(`[Test 2] ${returnResult.done === true && returnResult.value === "VALUE" ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 2] Step 9: Verify all 5 pending calls resolve with {done: true, value: undefined}');
    await delay(100);
    const results = await Promise.all(pending);
    let allCorrect = true;
    let yieldedData = false;
    for (let i = 0; i < results.length; i++) {
      log(`[Test 2] Pending call ${i+1}: ${JSON.stringify(results[i])}`);
      if (results[i].done !== true || results[i].value !== undefined) {
        allCorrect = false;
      }
      if (typeof results[i].value === 'number') {
        yieldedData = true;
      }
    }
    log(`[Test 2] All pending calls correct: ${allCorrect ? "✅ PASS" : "❌ FAIL"}`);
    log(`[Test 2] Zero yielded data values: ${!yieldedData ? "✅ PASS" : "❌ FAIL"}`);
    log('');
  })();

  // ============================================================================
  log('='.repeat(80));
  log('TEST 3: return() with subsequent next() calls');
  log('='.repeat(80));

  await (async function test3() {
    const genInstance = new InterruptibleAsyncGenerator<number>();
    const generator = genInstance[Symbol.asyncIterator]();

    log('[Test 3] Step 1: Call return("VALUE")');
    const returnResult = await generator.return("VALUE");
    log(`[Test 3] return("VALUE") returned: ${JSON.stringify(returnResult)}`);
    log(`[Test 3] Expected: {done: true, value: "VALUE"}`);
    log(`[Test 3] ${returnResult.done === true && returnResult.value === "VALUE" ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 3] Step 2: Call next()');
    const next1 = await generator.next();
    log(`[Test 3] next() returned: ${JSON.stringify(next1)}`);
    log(`[Test 3] Expected: {done: true, value: undefined}`);
    log(`[Test 3] ${next1.done === true && next1.value === undefined ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 3] Step 3: Call next() again');
    const next2 = await generator.next();
    log(`[Test 3] next() returned: ${JSON.stringify(next2)}`);
    log(`[Test 3] Expected: {done: true, value: undefined}`);
    log(`[Test 3] ${next2.done === true && next2.value === undefined ? "✅ PASS" : "❌ FAIL"}`);
    log('');
  })();

  // ============================================================================
  log('='.repeat(80));
  log('TEST 4: throw() immediate return values');
  log('='.repeat(80));

  await (async function test4() {
    log('[Test 4a] Active state');
    const gen4a = new InterruptibleAsyncGenerator<number>();
    const iter4a = gen4a[Symbol.asyncIterator]();

    let rejected4a = false;
    try {
      await iter4a.throw(new Error("TEST_ERROR"));
    } catch (e: any) {
      rejected4a = true;
      log(`[Test 4a] throw() rejected with: ${e.message}`);
    }
    log(`[Test 4a] Expected: rejected with error`);
    log(`[Test 4a] ${rejected4a ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 4b] Aborted state');
    const gen4b = new InterruptibleAsyncGenerator<number>();
    const iter4b = gen4b[Symbol.asyncIterator]();

    const return4b = await iter4b.return();
    log(`[Test 4b] return() returned: ${JSON.stringify(return4b)}`);
    let rejected4b = false;
    try {
      await iter4b.throw(new Error("TEST_ERROR"));
    } catch (e: any) {
      rejected4b = true;
      log(`[Test 4b] throw() rejected with: ${e.message}`);
    }
    log(`[Test 4b] Expected: rejected with error`);
    log(`[Test 4b] ${rejected4b ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 4c] Terminated state');
    const gen4c = new InterruptibleAsyncGenerator<number>();
    const iter4c = gen4c[Symbol.asyncIterator]();

    let rejected4cFirst = false;
    try {
      await iter4c.throw(new Error("ERROR1"));
    } catch (e: any) {
      rejected4cFirst = true;
      log(`[Test 4c] First throw(ERROR1) rejected with: ${e.message}`);
    }
    log(`[Test 4c] First throw() rejected: ${rejected4cFirst ? "yes" : "no"}`);

    let rejected4c = false;
    try {
      await iter4c.throw(new Error("ERROR2"));
    } catch (e: any) {
      rejected4c = true;
      log(`[Test 4c] throw() rejected with: ${e.message}`);
    }
    log(`[Test 4c] Expected: rejected with ERROR2`);
    log(`[Test 4c] ${rejected4c ? "✅ PASS" : "❌ FAIL"}`);
    log('');
  })();

  // ============================================================================
  log('='.repeat(80));
  log('TEST 5: throw() with pending next() calls');
  log('='.repeat(80));

  await (async function test5() {
    const genInstance = new InterruptibleAsyncGenerator<number>();
    const generator = genInstance[Symbol.asyncIterator]();

    log('[Test 5] Step 1: Add initial values [1, 2, 3, 4, 5]');
    genInstance.unblockAndQueue([1, 2, 3, 4, 5]);

    log('[Test 5] Step 2: Consume all 5 values');
    for (let i = 0; i < 5; i++) {
      const result = await generator.next();
      log(`[Test 5] Consumed value ${result.value}`);
    }
    log('[Test 5] Generator now blocked');
    log('');

    log('[Test 5] Step 3: Queue 2 next() calls');
    const call1 = generator.next();
    const call2 = generator.next();
    log('');

    log('[Test 5] Step 4: Add values [6, 7]');
    genInstance.unblockAndQueue([6, 7]);

    log('[Test 5] Step 5: Wait 50ms and verify pause/restart');
    await delay(50);
    const result1 = await call1;
    const result2 = await call2;
    log(`[Test 5] Call 1 received: ${result1.value}, Call 2 received: ${result2.value}`);
    log(`[Test 5] Pause/restart: ${result1.value === 6 && result2.value === 7 ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 5] Step 6: Queue 5 next() calls');
    const pending: Promise<any>[] = [];
    for (let i = 0; i < 5; i++) {
      pending.push(generator.next());
    }
    log('');

    log('[Test 5] Step 7: Call throw(error)');
    let rejected = false;
    try {
      await generator.throw(new Error("TEST_ERROR"));
    } catch (e: any) {
      rejected = true;
      log(`[Test 5] throw() rejected with: ${e.message}`);
    }
    log(`[Test 5] Expected: rejected with error`);
    log(`[Test 5] ${rejected ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 5] Step 8: Verify all 5 pending calls');
    await delay(100);
    const results = await Promise.all(pending);
    let allCorrect = true;
    let yieldedData = false;
    for (let i = 0; i < results.length; i++) {
      log(`[Test 5] Pending call ${i+1}: ${JSON.stringify(results[i])}`);
      if (results[i].done !== true || results[i].value !== undefined) {
        allCorrect = false;
      }
      if (typeof results[i].value === 'number') {
        yieldedData = true;
      }
    }
    log(`[Test 5] All pending calls correct: ${allCorrect ? "✅ PASS" : "❌ FAIL"}`);
    log(`[Test 5] Zero yielded data values: ${!yieldedData ? "✅ PASS" : "❌ FAIL"}`);
    log('');
  })();

  // ============================================================================
  log('='.repeat(80));
  log('TEST 6: throw() with subsequent next() calls');
  log('='.repeat(80));

  await (async function test6() {
    const genInstance = new InterruptibleAsyncGenerator<number>();
    const generator = genInstance[Symbol.asyncIterator]();

    log('[Test 6] Step 1: Call throw(error)');
    let rejected = false;
    try {
      await generator.throw(new Error("TEST_ERROR"));
    } catch (e: any) {
      rejected = true;
      log(`[Test 6] throw() rejected with: ${e.message}`);
    }
    log(`[Test 6] Expected: rejected with error`);
    log(`[Test 6] ${rejected ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 6] Step 2: Call next()');
    const next1 = await generator.next();
    log(`[Test 6] next() returned: ${JSON.stringify(next1)}`);
    log(`[Test 6] Expected: {done: true, value: undefined}`);
    log(`[Test 6] ${next1.done === true && next1.value === undefined ? "✅ PASS" : "❌ FAIL"}`);
    log('');

    log('[Test 6] Step 3: Call next() again');
    const next2 = await generator.next();
    log(`[Test 6] next() returned: ${JSON.stringify(next2)}`);
    log(`[Test 6] Expected: {done: true, value: undefined}`);
    log(`[Test 6] ${next2.done === true && next2.value === undefined ? "✅ PASS" : "❌ FAIL"}`);
    log('');
  })();

  // ============================================================================
  log('='.repeat(80));
  log('TEST 7: FIFO Bidirectional Blocking - Both sides intermittent');
  log('='.repeat(80));

  await (async function test7() {
    const genInstance = new InterruptibleAsyncGenerator<number>();
    const generator = genInstance[Symbol.asyncIterator]();

    let yieldCount = 0;
    let nextCallCount = 0;
    let maxConsumerAhead = 0; // next() calls ahead of yields
    let maxProducerAhead = 0; // yields ahead of next() calls

    log('[Test 7] Starting independent producer and consumer with random delays');

    // Producer with variable timing (0-50ms delays)
    const producerInterval = setInterval(() => {
      if (yieldCount >= 100) {
        clearInterval(producerInterval);
        return;
      }

      const batchSize = Math.floor(Math.random() * 3) + 1; // 1-3 values
      const batch: number[] = [];
      for (let i = 0; i < batchSize && yieldCount < 100; i++) {
        yieldCount++;
        batch.push(yieldCount);
      }

      if (batch.length > 0) {
        genInstance.unblockAndQueue(batch);

        const consumerAhead = nextCallCount - yieldCount;
        const producerAhead = yieldCount - nextCallCount;

        if (consumerAhead > maxConsumerAhead) {
          maxConsumerAhead = consumerAhead;
        }
        if (producerAhead > maxProducerAhead) {
          maxProducerAhead = producerAhead;
        }

        if (yieldCount % 20 === 0) {
          const blocking = consumerAhead > 0 ? `Consumer ahead: ${consumerAhead}` : `Producer ahead: ${producerAhead}`;
          log(`  [Producer] Yielded ${yieldCount}/100 - ${blocking}`);
        }
      }
    }, Math.random() * 50); // Variable producer timing

    const results: Array<{expect: number, receivedPromise: Promise<any>, receivedValue?: number}> = [];

    // Consumer with variable timing (0-40ms delays)
    log('[Test 7] Consumer calling next() with random delays...');
    for (let i = 1; i <= 100; i++) {
      nextCallCount++;
      const promise = generator.next().then(r => r.value as number);
      results.push({ expect: i, receivedPromise: promise });

      if (i % 20 === 0) {
        const consumerAhead = nextCallCount - yieldCount;
        const producerAhead = yieldCount - nextCallCount;
        const blocking = consumerAhead > 0 ? `Consumer ahead: ${consumerAhead}` : `Producer ahead: ${producerAhead}`;
        log(`  [Consumer] Called next() ${i}/100 - ${blocking}`);
      }

      await delay(Math.random() * 40); // Variable consumer timing
    }
    log(`[Test 7] All ${nextCallCount} next() calls fired`);

    log('[Test 7] Waiting for all promises to resolve...');
    const resolvedValues = await Promise.all(results.map(r => r.receivedPromise));

    clearInterval(producerInterval);

    for (let i = 0; i < results.length; i++) {
      results[i].receivedValue = resolvedValues[i];
    }

    log('[Test 7] Verifying no values dropped...');
    const receivedCount = results.filter(r => r.receivedValue !== undefined).length;
    log(`[Test 7] Received ${receivedCount}/100 values`);

    const uniqueValues = new Set(results.map(r => r.receivedValue).filter(v => v !== undefined));
    log(`[Test 7] Unique values: ${uniqueValues.size}`);

    let missingValues: number[] = [];
    for (let i = 1; i <= 100; i++) {
      if (!uniqueValues.has(i)) {
        missingValues.push(i);
      }
    }

    if (receivedCount === 100 && uniqueValues.size === 100 && missingValues.length === 0) {
      log(`  ✅ PASS: All 100 values received, no drops, no duplicates`);
    } else {
      log(`  ❌ FAIL: ${100 - receivedCount} values dropped, ${100 - uniqueValues.size} duplicates, ${missingValues.length} missing`);
      if (missingValues.length > 0 && missingValues.length <= 10) {
        log(`     Missing values: ${missingValues.join(', ')}`);
      }
    }

    log('[Test 7] Verifying FIFO ordering...');
    let violations = 0;
    for (let i = 0; i < results.length; i++) {
      const expected = results[i].expect;
      const actual = results[i].receivedValue;
      if (expected !== actual) {
        if (violations < 5) {
          log(`  ❌ VIOLATION at position ${i}: expected ${expected}, got ${actual}`);
        }
        violations++;
      }
    }

    if (violations === 0) {
      log(`  ✅ PASS: All 100 values in correct FIFO order`);
    } else {
      log(`  ❌ FAIL: ${violations} ordering violations detected`);
      if (violations > 5) {
        log(`     (showing first 5 violations only)`);
      }
    }

    log(`[Test 7] Max consumer ahead (blocked): ${maxConsumerAhead}`);
    log(`[Test 7] Max producer ahead (values queued): ${maxProducerAhead}`);
    log('');
  })();

  // ============================================================================
  log('='.repeat(80));
  log('TEST 8: Timing of pending call resolution');
  log('='.repeat(80));

  await (async function test8() {
    log('[Test 8a] return() timing');
    const genInstance8a = new InterruptibleAsyncGenerator<number>();
    const generator8a = genInstance8a[Symbol.asyncIterator]();

    log('[Test 8a] Step 1: Add initial values [1, 2, 3]');
    genInstance8a.unblockAndQueue([1, 2, 3]);

    log('[Test 8a] Step 2: Consume all 3 values');
    for (let i = 0; i < 3; i++) {
      await generator8a.next();
    }
    log('[Test 8a] Generator now blocked');
    log('');

    log('[Test 8a] Step 3: Queue 5 next() calls');
    const pendingCalls: Array<{id: number, promise: Promise<any>, resolvedAt?: number}> = [];
    for (let i = 0; i < 5; i++) {
      const callId = i + 1;
      const promise = generator8a.next().then(result => {
        const timestamp = Date.now() - startTime;
        pendingCalls[i].resolvedAt = timestamp;
        log(`[Test 8a] >>> Pending call ${callId} resolved at T+${timestamp}ms`);
        return result;
      });
      pendingCalls.push({ id: callId, promise });
    }
    log('[Test 8a] 5 next() calls queued');
    log('');

    log('[Test 8a] Step 4: Call return("TERMINATED")');
    let returnResolvedAt: number | undefined;
    const returnPromise = generator8a.return("TERMINATED").then(result => {
      returnResolvedAt = Date.now() - startTime;
      log(`[Test 8a] >>> return() resolved at T+${returnResolvedAt}ms`);
      return result;
    });

    await returnPromise;
    await Promise.all(pendingCalls.map(c => c.promise));
    await delay(50); // Let all logs flush

    log('');
    log('[Test 8a] TIMING ANALYSIS:');
    log(`[Test 8a] return() resolved at: T+${returnResolvedAt}ms`);
    for (const call of pendingCalls) {
      log(`[Test 8a] Pending call ${call.id} resolved at: T+${call.resolvedAt}ms (${call.resolvedAt! < returnResolvedAt! ? 'BEFORE' : call.resolvedAt! > returnResolvedAt! ? 'AFTER' : 'SAME TIME AS'} return())`);
    }
    log('');

    log('[Test 8b] throw() timing');
    const genInstance8b = new InterruptibleAsyncGenerator<number>();
    const generator8b = genInstance8b[Symbol.asyncIterator]();

    log('[Test 8b] Step 1: Add initial values [1, 2, 3]');
    genInstance8b.unblockAndQueue([1, 2, 3]);

    log('[Test 8b] Step 2: Consume all 3 values');
    for (let i = 0; i < 3; i++) {
      await generator8b.next();
    }
    log('[Test 8b] Generator now blocked');
    log('');

    log('[Test 8b] Step 3: Queue 5 next() calls');
    const pendingCalls8b: Array<{id: number, promise: Promise<any>, resolvedAt?: number}> = [];
    for (let i = 0; i < 5; i++) {
      const callId = i + 1;
      const promise = generator8b.next().then(result => {
        const timestamp = Date.now() - startTime;
        pendingCalls8b[i].resolvedAt = timestamp;
        log(`[Test 8b] >>> Pending call ${callId} resolved at T+${timestamp}ms`);
        return result;
      });
      pendingCalls8b.push({ id: callId, promise });
    }
    log('[Test 8b] 5 next() calls queued');
    log('');

    log('[Test 8b] Step 4: Call throw(error)');
    let throwResolvedAt: number | undefined;
    const throwPromise = generator8b.throw(new Error("TERMINATED")).catch(error => {
      throwResolvedAt = Date.now() - startTime;
      log(`[Test 8b] >>> throw() rejected at T+${throwResolvedAt}ms`);
      return error;
    });

    await throwPromise;
    await Promise.all(pendingCalls8b.map(c => c.promise));
    await delay(50); // Let all logs flush

    log('');
    log('[Test 8b] TIMING ANALYSIS:');
    log(`[Test 8b] throw() rejected at: T+${throwResolvedAt}ms`);
    for (const call of pendingCalls8b) {
      log(`[Test 8b] Pending call ${call.id} resolved at: T+${call.resolvedAt}ms (${call.resolvedAt! < throwResolvedAt! ? 'BEFORE' : call.resolvedAt! > throwResolvedAt! ? 'AFTER' : 'SAME TIME AS'} throw())`);
    }
    log('');
  })();

  // ============================================================================
  log('='.repeat(80));
  log('TEST 9: FIFO with Buffer Clearing - Verify no corruption');
  log('='.repeat(80));

  await (async function test9() {
    const genInstance = new InterruptibleAsyncGenerator<number>();
    const generator = genInstance[Symbol.asyncIterator]();

    let addedCount = 0; // How many values producer has added to queue
    let nextCallCount = 0;
    const clearedValues: number[] = [];
    let clearCheckpoint = 30; // Clear at 30, 60, 90
    let expectedCount = 100; // How many values consumer should receive (100 - cleared)
    let receivedCount = 0; // How many values consumer has received

    log('[Test 9] Starting producer and consumer with buffer clearing at 30, 60, 90');

    // Producer with variable timing
    const producerInterval = setInterval(() => {
      if (addedCount >= 100) {
        clearInterval(producerInterval);
        log('[Test 9] Producer finished adding 100 values');
        return;
      }

      const batchSize = Math.floor(Math.random() * 3) + 1;
      const batch: number[] = [];
      for (let i = 0; i < batchSize && addedCount < 100; i++) {
        addedCount++;
        batch.push(addedCount);
      }

      if (batch.length > 0) {
        genInstance.unblockAndQueue(batch);

        // Clear buffer at checkpoints (after producer has ADDED 30, 60, 90 values)
        if (addedCount >= clearCheckpoint && clearCheckpoint <= 90) {
          const cleared = genInstance.clearBuffer();
          if (cleared.length > 0) {
            clearedValues.push(...cleared);
            expectedCount -= cleared.length;
            log(`  [Clear] After producer added ${addedCount} values: cleared ${cleared.length} from buffer [${cleared.join(', ')}]`);
            log(`  [Clear] Expected consumer to receive: ${expectedCount} values (100 - ${100 - expectedCount} cleared)`);
          }
          clearCheckpoint += 30;
        }

        if (addedCount % 20 === 0) {
          log(`  [Producer] Added ${addedCount}/100 values to queue`);
        }
      }
    }, Math.random() * 50);

    const results: Array<{expect: number, receivedPromise: Promise<any>, receivedValue?: number}> = [];

    // Consumer with variable timing
    log('[Test 9] Consumer calling next() with random delays...');
    for (let i = 1; i <= 100; i++) {
      nextCallCount++;
      const promise = generator.next().then(r => {
        const value = r.value as number;
        if (value !== undefined) {
          receivedCount++;
          if (receivedCount === expectedCount) {
            log(`  [Consumer] Received all ${expectedCount} expected values, calling dispose()`);
            genInstance.dispose();
          }
        }
        return value;
      });
      results.push({ expect: i, receivedPromise: promise });
      await delay(Math.random() * 40);
    }
    log(`[Test 9] All ${nextCallCount} next() calls fired`);

    log('[Test 9] Waiting for all promises to resolve...');
    const resolvedValues = await Promise.all(results.map(r => r.receivedPromise));

    clearInterval(producerInterval);

    for (let i = 0; i < results.length; i++) {
      results[i].receivedValue = resolvedValues[i];
    }

    const receivedSet = new Set(results.map(r => r.receivedValue).filter(v => v !== undefined));
    const clearedSet = new Set(clearedValues);

    log('');
    log('[Test 9] VERIFICATION:');
    log(`[Test 9] Total values cleared: ${clearedValues.length}`);
    log(`[Test 9] Cleared values: [${clearedValues.join(', ')}]`);
    log(`[Test 9] Total values received: ${receivedSet.size}`);

    // Check a) None of the cleared values are in final output
    const clearedInOutput = clearedValues.filter(v => receivedSet.has(v));
    if (clearedInOutput.length === 0) {
      log(`  ✅ PASS: No cleared values in output`);
    } else {
      log(`  ❌ FAIL: ${clearedInOutput.length} cleared values found in output: [${clearedInOutput.join(', ')}]`);
    }

    // Check b) All non-cleared values are in output
    const expectedValues = [];
    for (let i = 1; i <= 100; i++) {
      if (!clearedSet.has(i)) {
        expectedValues.push(i);
      }
    }

    const missingValues = expectedValues.filter(v => !receivedSet.has(v));
    if (missingValues.length === 0) {
      log(`  ✅ PASS: All ${expectedValues.length} non-cleared values received`);
    } else {
      log(`  ❌ FAIL: ${missingValues.length} non-cleared values missing from output`);
      if (missingValues.length <= 10) {
        log(`     Missing: [${missingValues.join(', ')}]`);
      }
    }

    // Check FIFO ordering of received values
    log('[Test 9] Verifying FIFO ordering of received values...');
    const receivedInOrder = results.map(r => r.receivedValue).filter(v => v !== undefined);
    let fifoViolations = 0;
    for (let i = 1; i < receivedInOrder.length; i++) {
      if (receivedInOrder[i] < receivedInOrder[i - 1]) {
        if (fifoViolations < 5) {
          log(`  ❌ FIFO VIOLATION: position ${i-1}=${receivedInOrder[i-1]}, position ${i}=${receivedInOrder[i]}`);
        }
        fifoViolations++;
      }
    }

    if (fifoViolations === 0) {
      log(`  ✅ PASS: FIFO ordering maintained for all received values`);
    } else {
      log(`  ❌ FAIL: ${fifoViolations} FIFO violations detected`);
    }

    log('');
  })();

  log('='.repeat(80));
  log('TEST SUITE COMPLETE');
  log('='.repeat(80));
}

runTests()
  .then(() => {
    log('');
    log(`Full output written to: ${logFile}`);
    log('Test suite completed');
    logStream.end(() => {
      process.exit(0);
    });
  })
  .catch(err => {
    log('Test failed: ' + err);
    logStream.end(() => {
      process.exit(1);
    });
  });
