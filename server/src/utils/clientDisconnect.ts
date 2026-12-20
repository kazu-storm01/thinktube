import type { Request, Response } from 'express';

export function abortOnClientDisconnect(
  req: Request,
  res: Response,
  controller: AbortController,
): () => boolean {
  let disconnected = false;

  const abort = () => {
    if (disconnected) return;
    disconnected = true;
    controller.abort();
  };
  const onResponseClose = () => {
    if (!res.writableEnded) abort();
  };

  req.once('aborted', abort);
  res.once('close', onResponseClose);

  return () => disconnected;
}
