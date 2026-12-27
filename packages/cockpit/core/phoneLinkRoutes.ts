// omac — the routes of a phone linked from the cockpit (#2096, phoneLink.ts), imported by server.ts. The answer of
// /code holds the phone's token: it goes to the page that asked, and no log nor table keeps it.

import { Refused, catalog } from '@omac/base/state.ts';
import { z } from 'zod';
import { deviceLabel, mountRoutes } from './api.ts';
import { LinkRefused, PHONE_LINKS } from './phoneLink.ts';

const RECEIPT = z.object({ id: z.string().min(1).max(100) }, { error: 'id: the notification received' });

const refusing = async <T>(move: () => T | Promise<T>): Promise<T> => {
  try {
    return await move();
  } catch (error) {
    if (error instanceof LinkRefused) throw new Refused(error.message);
    throw error;
  }
};

mountRoutes((app, { route, send, checked }) => {
  app.get('/api/phone-link', route((req, res) => send(req, res, 200, { ok: true, phone: PHONE_LINKS.phone() })));
  app.get('/api/phone-link/computer', route(async (req, res) => send(req, res, 200, { ok: true, computer: await refusing(PHONE_LINKS.computer) })));
  app.post('/api/phone-link/address', route(async (req, res) => send(req, res, 200, { ok: true, computer: await refusing(PHONE_LINKS.address) })));
  app.post('/api/phone-link/code', route(async (req, res) => send(req, res, 200, { ok: true, ...(await refusing(PHONE_LINKS.code)) })));
  app.post('/api/phone-link/close', route(async (req, res) => {
    await refusing(PHONE_LINKS.close);
    return send(req, res, 200, { ok: true });
  }));
  // From the phone's own page: who it is comes from its token.
  app.post('/api/phone-link/hello', route((req, res, call) => send(req, res, 200, { ok: true, ...PHONE_LINKS.hello(call.get('device'), deviceLabel(String(req.headers['user-agent'] ?? ''))) })));
  app.post('/api/phone-link/test', route(async (req, res) => {
    const { text } = await catalog();
    await refusing(() => PHONE_LINKS.test({ title: text['phone_link.test.title'] ?? 'omac', body: text['phone_link.test.body'] ?? '' }));
    return send(req, res, 200, { ok: true, phone: PHONE_LINKS.phone() });
  }));
  app.post('/api/phone-link/received', route((req, res, call) => send(req, res, 200, { ok: PHONE_LINKS.received(call.get('device'), checked(call, RECEIPT).id) })));
});
