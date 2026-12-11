import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map } from 'rxjs';

/** Successful JSON responses are wrapped as { data }. Strings (the HTML share page) and empty bodies pass through. */
@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  intercept(_c: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(map((d) => (d === undefined || d === null || typeof d === 'string' ? d : { data: d })));
  }
}
