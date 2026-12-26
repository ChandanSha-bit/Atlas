import { describe, it, expect, mock, beforeEach, beforeAll } from 'bun:test';

const mockScan = mock(async () => ['0', []] as [string, string[]]);
const mockDel = mock(async () => 0);

mock.module('ioredis', () => ({
  default: class MockRedis {
    on() {}
    scan = mockScan;
    del = mockDel;
    get = mock(async () => null);
    setex = mock(async () => 'OK');
  },
}));

mock.module('../utils/logger', () => ({
  default: {
    info: () => {},
    warn: () => {},
    error: () => {},
  },
}));

let clearPattern: typeof import('../config/redis').clearPattern;

beforeAll(async () => {
  process.env.REDIS_URL = 'redis://localhost:6379';
  ({ clearPattern } = await import('../config/redis'));
});

describe('redis clearPattern', () => {
  beforeEach(() => {
    mockScan.mockClear();
    mockDel.mockClear();
  });

  it('iterates with SCAN across cursor pages and deletes matched keys', async () => {
    mockScan
      .mockResolvedValueOnce(['42', ['chats:u1:1:30', 'chats:u1:2:30']])
      .mockResolvedValueOnce(['0', ['chats:u1:3:30']]);

    await clearPattern('chats:u1:*');

    expect(mockScan).toHaveBeenCalledTimes(2);
    expect(mockScan).toHaveBeenNthCalledWith(1, '0', 'MATCH', 'chats:u1:*', 'COUNT', 100);
    expect(mockScan).toHaveBeenNthCalledWith(2, '42', 'MATCH', 'chats:u1:*', 'COUNT', 100);
    expect(mockDel).toHaveBeenCalledTimes(2);
    expect(mockDel).toHaveBeenNthCalledWith(1, 'chats:u1:1:30', 'chats:u1:2:30');
    expect(mockDel).toHaveBeenNthCalledWith(2, 'chats:u1:3:30');
  });
});
