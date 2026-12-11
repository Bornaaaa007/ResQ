/* Writes docs/openapi.json and docs/API_ENDPOINTS.md from the real controllers (run after `npm run build`). No network needed except the DB. */
process.env.NODE_ENV = 'test';
Object.assign(process.env, { PUBLIC_BASE_URL: 'http://localhost:3000', FIREBASE_PROJECT_ID: 'doc', FIREBASE_CLIENT_EMAIL: 'x@doc.iam.gserviceaccount.com', FIREBASE_PRIVATE_KEY: 'x', ENABLE_SCHEDULER: 'false' });
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/resq_test'; process.env.DATABASE_SSL = 'false';
const fs = require('fs'); const path = require('path');
(async () => {
  const { Test } = require('@nestjs/testing'); const { SwaggerModule, DocumentBuilder } = require('@nestjs/swagger');
  const { AppModule } = require('../dist/app.module'); const { configureApp } = require('../dist/main');
  const { FirebaseGateway } = require('../dist/firebase/firebase-admin.service');
  const stub = { isReady: () => true, verifyIdToken: async () => { throw new Error('stub'); } };
  const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseGateway).useValue(stub).compile();
  const app = mod.createNestApplication(); configureApp(app, { corsOrigins: [], apiPrefix: 'api' }); await app.init();
  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('ResQ API').setVersion('1.0').addBearerAuth().build());
  fs.writeFileSync(path.join(__dirname, '../docs/openapi.json'), JSON.stringify(doc, null, 2));
  const rows = []; let n = 0;
  for (const [p, ops] of Object.entries(doc.paths)) for (const [m, o] of Object.entries(ops)) { n++; rows.push(`| ${m.toUpperCase()} | \`${p}\` | ${o.tags?.[0] ?? ''} | ${o.security?.length ? 'Bearer' : 'public'} |`); }
  rows.sort();
  fs.writeFileSync(path.join(__dirname, '../docs/API_ENDPOINTS.md'), `# Endpoint list (generated from the code: ${n} operations)\n\n| Method | Path | Group | Auth |\n|---|---|---|---|\n${rows.join('\n')}\n`);
  console.log('endpoints:', n); await app.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
