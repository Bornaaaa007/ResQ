import { Module } from '@nestjs/common';
/** Audit records are written by SQL functions (fn_audit) and read through GET /v1/admin/audit (audit.view). No write API exists on purpose. */
@Module({})
export class AuditModule {}
