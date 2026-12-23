import { Test } from '@nestjs/testing';
import { Body, Controller, Post } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { afterEach, describe, expect, it } from 'vitest';

import { registerBodyParsers } from '../../body-parsers';
import { createFastifyAdapter } from './fastify-adapter';
import { configureValidation } from '../validation/configure-validation';

const URL = '/api/v1';
const ONE_MIB = 1024 * 1024;

@Controller('probe')
class RequestBodyProbeController {
  @Post('echo')
  public echo(@Body() body: unknown): { received: unknown } {
    return { received: body };
  }
}

describe('AUTH-12 request body policy over HTTP', () => {
  let app: NestFastifyApplication | undefined;

  const bootApp = async (): Promise<NestFastifyApplication> => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RequestBodyProbeController],
    }).compile();
    const adapter = createFastifyAdapter();
    registerBodyParsers(adapter);
    const instance = moduleRef.createNestApplication<NestFastifyApplication>(
      adapter,
      { logger: false },
    );
    configureValidation(instance);
    instance.setGlobalPrefix('api/v1');
    await instance.init();
    await instance.getHttpAdapter().getInstance().ready();
    app = instance;
    return instance;
  };

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('answers 400 with the API error envelope for malformed JSON on a normal route', async () => {
    const instance = await bootApp();

    const res = await instance.inject({
      method: 'POST',
      url: `${URL}/probe/echo`,
      headers: { 'content-type': 'application/json' },
      payload: '{ "broken": ',
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      statusCode: 400,
      message: 'Invalid JSON body',
      error: 'Bad Request',
    });
  });

  it('keeps valid JSON bodies, including top-level strings, reaching the handler', async () => {
    const instance = await bootApp();

    const object = await instance.inject({
      method: 'POST',
      url: `${URL}/probe/echo`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ hello: 'world' }),
    });
    const string = await instance.inject({
      method: 'POST',
      url: `${URL}/probe/echo`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify('Session report'),
    });

    expect(object.statusCode).toBe(201);
    expect(object.json()).toEqual({ received: { hello: 'world' } });
    expect(string.statusCode).toBe(201);
    expect(string.json()).toEqual({ received: 'Session report' });
  });

  it('refuses a body over the explicit 1 MiB limit with 413 before the handler', async () => {
    const instance = await bootApp();

    const res = await instance.inject({
      method: 'POST',
      url: `${URL}/probe/echo`,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ data: 'x'.repeat(ONE_MIB) }),
    });

    expect(res.statusCode).toBe(413);
    expect(res.json().statusCode).toBe(413);
  });
});
