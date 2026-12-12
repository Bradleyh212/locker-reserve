import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { RedisCacheService } from '../cache/redis-cache.service';
import { digest } from './access-policy';
import type { Request, Response } from 'express';
@Injectable()
export class ReservationCredentialGuard implements CanActivate {
  constructor(private cache: RedisCacheService) {}

  async canActivate(context: ExecutionContext) {
    const http = context.switchToHttp();
    http.getResponse<Response>().setHeader('Cache-Control', 'no-store');
    http.getResponse<Response>().setHeader('Referrer-Policy', 'no-referrer');
    const req = http.getRequest<Request>();
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
      req.socket.remoteAddress ?? '',
    );
    if (!req.secure && (process.env.NODE_ENV === 'production' || !local))
      throw new ForbiddenException(
        'HTTPS is required for reservation credentials',
      );
    if (process.env.NODE_ENV === 'production' && req.path.startsWith('/public/'))
      await this.cache.limitAccess('booking:' + digest(req.ip ?? 'unknown'), 180, 60);
    return true;
  }
}
