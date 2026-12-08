import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Socket } from 'socket.io';
import type { RedisService } from '../../common/redis/redis.service';
import { NotificationsGateway } from './notifications.gateway';

/**
 * The Socket.IO handshake is the only authentication a notification socket
 * gets. A socket that cannot prove whose it is must be disconnected, never
 * left connected outside a room, and a valid one joins only its own user's
 * room, so `emitToUser` cannot reach anybody else.
 */
const SECRET = 'test-access-secret';
const jwt = new JwtService({});

function gateway() {
  return new NotificationsGateway(
    jwt,
    new ConfigService({ JWT_SECRET: SECRET }),
    { client: null } as unknown as RedisService,
  );
}

function socket(handshake: { auth?: object; headers?: object }) {
  return {
    handshake: { auth: {}, headers: {}, ...handshake },
    join: jest.fn(),
    disconnect: jest.fn(),
  } as unknown as Socket & { join: jest.Mock; disconnect: jest.Mock };
}

describe('NotificationsGateway.handleConnection', () => {
  it('puts a socket with a valid token in its own user room', () => {
    const token = jwt.sign({ sub: 'user-1' }, { secret: SECRET });
    const client = socket({ auth: { token } });

    gateway().handleConnection(client);

    expect(client.join).toHaveBeenCalledWith(expect.stringContaining('user-1'));
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('accepts the token from an Authorization header as well', () => {
    const token = jwt.sign({ sub: 'user-2' }, { secret: SECRET });
    const client = socket({ headers: { authorization: `Bearer ${token}` } });

    gateway().handleConnection(client);

    expect(client.join).toHaveBeenCalledWith(expect.stringContaining('user-2'));
  });

  it.each([
    ['no token', () => socket({})],
    ['a garbage token', () => socket({ auth: { token: 'not-a-jwt' } })],
    [
      'a token signed with another secret',
      () =>
        socket({
          auth: { token: jwt.sign({ sub: 'u' }, { secret: 'other' }) },
        }),
    ],
    [
      'an expired token',
      () =>
        socket({
          auth: {
            token: jwt.sign(
              { sub: 'u', exp: Math.floor(Date.now() / 1000) - 60 },
              { secret: SECRET },
            ),
          },
        }),
    ],
  ])('disconnects a socket with %s', (_label, make) => {
    const client = make();

    gateway().handleConnection(client);

    expect(client.disconnect).toHaveBeenCalled();
    expect(client.join).not.toHaveBeenCalled();
  });
});
