// @ts-nocheck
import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import path from 'path';
import { createServer } from 'http';
import { connectDatabase } from './config/database.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { assertJwtConfig } from './utils/jwt.js';
import { cookieParserMiddleware, csrfProtect } from './middleware/cookiesAndCsrf.js';
import { activityLogger } from './middleware/activityLogger.js';
import { startUsageMaintenance } from './utils/usageTracking.js';
import { requestLogger } from './utils/logger.js';
import { startEscalationCron } from './services/escalationService.js';
import { initializeSocket } from './config/socket.js';
import { startAllCronJobs } from './services/cronService.js';

// Load env vars
dotenv.config();

// Refuse to start without a strong JWT_SECRET (>= 32 chars in production, no weak/fallback secret)
assertJwtConfig();

// Import routes
import authRoutes from './routes/authRoutes.js';
import organizationRoutes from './routes/organizationRoutes.js';
import licenseRoutes from './routes/licenseRoutes.js';
import departmentRoutes from './routes/departmentRoutes.js';
import userRoutes from './routes/userRoutes.js';
import taskRoutes from './routes/taskRoutes.js';
import studentRoutes from './routes/studentRoutes.js';
import hrRoutes from './routes/hrRoutes.js';
import hiringRoutes from './routes/hiringRoutes.js';
import financeRoutes from './routes/financeRoutes.js';
import operationsRoutes from './routes/operationsRoutes.js';
import salesRoutes from './routes/salesRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import escalationRoutes from './routes/escalationRoutes.js';
import payrollRoutes from './routes/payrollRoutes.js';
import attendanceRoutes from './routes/attendanceRoutes.js';
// New enhancement routes
import ceoRoutes from './routes/ceoRoutes.js';
import orgAdminRoutes from './routes/orgAdminRoutes.js';
import subDepartmentRoutes from './routes/subDepartmentRoutes.js';
import credentialRoutes from './routes/credentialRoutes.js';
import editDeleteRoutes from './routes/editDeleteRoutes.js';
import reregRoutes from './routes/reregRoutes.js';
import referralRoutes from './routes/referralRoutes.js';
import { productsRouter, clientReferralsRouter } from './routes/clientReferralRoutes.js';
import sessionRequestRoutes from './routes/sessionRequestRoutes.js';
import gstRoutes from './routes/gstRoutes.js';
import backupRoutes from './routes/backupRoutes.js';
import incentiveRoutes from './routes/incentiveRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import publicRoutes from './routes/publicRoutes.js';
import enrollmentRoutes from './routes/enrollmentRoutes.js';
import commissionRoutes from './routes/commissionRoutes.js';
import frontOfficeRoutes from './routes/frontOfficeRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import teamPermissionRoutes from './routes/teamPermissionRoutes.js';
import usageRoutes from './routes/usageRoutes.js';
import performanceRoutes from './routes/performanceRoutes.js';
import {
  documentCategoriesRouter,
  documentRequirementsRouter,
  enrollmentDocumentsRouter,
  documentReportsRouter,
} from './routes/documentRequirementsRoutes.js';

const app: Application = express();
app.set('trust proxy', 1);

// Connect to database
connectDatabase();

// CORS allowlist (exact origins, ignoring empty strings and "*")
const allowedCorsOrigins = (process.env.CORS_ORIGIN || process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter((o) => o !== '' && o !== '*');

// Security headers + CSP compatible with the React SPA, Google Fonts, signed uploads, and Socket.io
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'", 'ws:', 'wss:', ...allowedCorsOrigins],
        frameAncestors: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedCorsOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS origin not allowed: ${origin}`));
    },
    credentials: true,
  })
);

// Parse cookies before upload/API routes
app.use(cookieParserMiddleware);

// Structured JSON request logging with request ID and duration
app.use(requestLogger);

// Serve uploaded documents privately behind authentication, org, and role checks
app.use('/uploads', uploadRoutes);

// Body parser with explicit size limit
const JSON_BODY_LIMIT = process.env.JSON_BODY_LIMIT || '2mb';
app.use(express.json({ limit: JSON_BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: JSON_BODY_LIMIT }));

// CSRF protection for cookie-authenticated mutating API requests
app.use('/api', csrfProtect);

// Action log middleware (attaches finish listener only; never reads bodies or delays responses)
app.use(activityLogger);

// Compression
app.use(compression());

// API version
const API_VERSION = process.env.API_VERSION || 'v1';

// Health probes (mounted before rate-limiting; no auth, no versions/hostnames/secrets)
app.use(`/api/${API_VERSION}/health`, healthRoutes);
app.use('/health', healthRoutes);

// Rate limiting (general API; stricter limits remain on /auth/login)
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW || '15') * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '600'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again later.',
  },
});

app.use('/api', limiter);

// Mount routes
app.use(`/api/${API_VERSION}/auth`, authRoutes);
app.use(`/api/${API_VERSION}/organizations`, organizationRoutes);
app.use(`/api/${API_VERSION}/licenses`, licenseRoutes);
app.use(`/api/${API_VERSION}/departments`, departmentRoutes);
app.use(`/api/${API_VERSION}/users`, userRoutes);
app.use(`/api/${API_VERSION}/tasks`, taskRoutes);
app.use(`/api/${API_VERSION}/students`, studentRoutes);
app.use(`/api/${API_VERSION}/hr`, hrRoutes);
app.use(`/api/${API_VERSION}/hiring`, hiringRoutes);
app.use(`/api/${API_VERSION}/finance`, financeRoutes);
app.use(`/api/${API_VERSION}/operations`, operationsRoutes);
app.use(`/api/${API_VERSION}/sales`, salesRoutes);
app.use(`/api/${API_VERSION}/dashboard`, dashboardRoutes);
app.use(`/api/${API_VERSION}/escalations`, escalationRoutes);
app.use(`/api/${API_VERSION}/payroll`, payrollRoutes);
app.use(`/api/${API_VERSION}/attendance`, attendanceRoutes);
// New enhancement routes
app.use(`/api/${API_VERSION}/ceo`, ceoRoutes);
app.use(`/api/${API_VERSION}/org`, orgAdminRoutes);
app.use(`/api/${API_VERSION}/sub-departments`, subDepartmentRoutes);
app.use(`/api/${API_VERSION}/subdepartments`, subDepartmentRoutes);
app.use(`/api/${API_VERSION}/credentials`, credentialRoutes);
app.use(`/api/${API_VERSION}/edit-delete`, editDeleteRoutes);
app.use(`/api/${API_VERSION}/rereg`, reregRoutes);
app.use(`/api/${API_VERSION}/referrals`, referralRoutes);
app.use(`/api/${API_VERSION}/products`, productsRouter);
app.use(`/api/${API_VERSION}/client-referrals`, clientReferralsRouter);
app.use(`/api/${API_VERSION}/sessions`, sessionRequestRoutes);
app.use(`/api/${API_VERSION}/gst`, gstRoutes);
app.use(`/api/${API_VERSION}/incentives`, incentiveRoutes);
app.use(`/api/${API_VERSION}/notifications`, notificationRoutes);
app.use(`/api/${API_VERSION}/public`, publicRoutes);
app.use(`/api/${API_VERSION}/enrollment`, enrollmentRoutes);
app.use(`/api/${API_VERSION}/backups`, backupRoutes);
app.use(`/api/${API_VERSION}/commissions`, commissionRoutes);
app.use(`/api/${API_VERSION}/front-office`, frontOfficeRoutes);
app.use(`/api/${API_VERSION}/uploads`, uploadRoutes);
app.use(`/api/${API_VERSION}/team-permissions`, teamPermissionRoutes);
app.use(`/api/${API_VERSION}/usage`, usageRoutes);
app.use(`/api/${API_VERSION}/performance`, performanceRoutes);
app.use(`/api/${API_VERSION}/document-categories`, documentCategoriesRouter);
app.use(`/api/${API_VERSION}/document-requirements`, documentRequirementsRouter);
app.use(`/api/${API_VERSION}/enrollments`, enrollmentDocumentsRouter);
app.use(`/api/${API_VERSION}/reports`, documentReportsRouter);

// Never mount debug routes in production
if (process.env.NODE_ENV !== 'production') {
  const { default: debugRoutes } = await import('./routes/debugRoutes.js');
  app.use(`/api/${API_VERSION}/debug`, debugRoutes);
}

// Error handlers
app.use(notFound);
app.use(errorHandler);

// Create HTTP server
const httpServer = createServer(app);

// Initialize Socket.io
if (process.env.NODE_ENV !== 'test') {
  initializeSocket(httpServer);
  console.log('✅ Socket.io initialized');
}

// Start cron jobs
if (process.env.NODE_ENV !== 'test') {
  startAllCronJobs();
}

const PORT = process.env.PORT || 5000;

const server = httpServer.listen(PORT, () => {
  if (process.env.NODE_ENV !== 'test') {
    startUsageMaintenance();
  }
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║                                                           ║
║   🚀 ERP System Server Running                           ║
║                                                           ║
║   Environment: ${process.env.NODE_ENV || 'development'}                              ║
║   Port: ${PORT}                                              ║
║   API Version: ${API_VERSION}                                       ║
║                                                           ║
║   📚 API Docs: http://localhost:${PORT}/api/${API_VERSION}           ║
║   ❤️  Health: http://localhost:${PORT}/health                ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝
  `);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (err: Error) => {
  console.error(`❌ Unhandled Rejection: ${err.message}`);
  server.close(() => process.exit(1));
});

export default app;
