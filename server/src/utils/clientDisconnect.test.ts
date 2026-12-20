import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { Request, Response } from 'express';
import { abortOnClientDisconnect } from './clientDisconnect';

function createEvents() {
  const req = new EventEmitter() as Request;
  const res = new EventEmitter() as Response;
  Object.defineProperty(res, 'writableEnded', {
    value: false,
    writable: true,
  });
  return { req, res };
}

describe('abortOnClientDisconnect', () => {
  it('does not abort when request body processing closes normally', () => {
    const { req, res } = createEvents();
    const controller = new AbortController();
    const isDisconnected = abortOnClientDisconnect(req, res, controller);

    req.emit('close');

    expect(controller.signal.aborted).toBe(false);
    expect(isDisconnected()).toBe(false);
  });

  it('aborts an interrupted request', () => {
    const { req, res } = createEvents();
    const controller = new AbortController();
    const isDisconnected = abortOnClientDisconnect(req, res, controller);

    req.emit('aborted');

    expect(controller.signal.aborted).toBe(true);
    expect(isDisconnected()).toBe(true);
  });

  it('aborts when the response closes before completion', () => {
    const { req, res } = createEvents();
    const controller = new AbortController();
    const isDisconnected = abortOnClientDisconnect(req, res, controller);

    res.emit('close');

    expect(controller.signal.aborted).toBe(true);
    expect(isDisconnected()).toBe(true);
  });

  it('does not abort after the response has completed', () => {
    const { req, res } = createEvents();
    const controller = new AbortController();
    const isDisconnected = abortOnClientDisconnect(req, res, controller);
    Object.defineProperty(res, 'writableEnded', { value: true });

    res.emit('close');

    expect(controller.signal.aborted).toBe(false);
    expect(isDisconnected()).toBe(false);
  });
});
