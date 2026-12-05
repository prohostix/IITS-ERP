import { Server as HTTPServer } from 'http';
import { Server, Socket } from 'socket.io';
import prisma from '../lib/prisma.js';
import { verifyToken } from '../utils/jwt.js';
import { ACCESS_COOKIE_NAME, parseCookieHeader } from '../middleware/cookiesAndCsrf.js';

interface SocketUser {
  id: string;
  role: string;
  organizationId: string | null;
  departmentId: string | null;
}

let io: Server | null = null;

export const initializeSocket = (httpServer: HTTPServer): Server => {
  const allowedOrigins = (process.env.CORS_ORIGIN || process.env.CLIENT_URL || 'http://localhost:5194')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o !== '' && o !== '*');

  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} not allowed by Socket CORS`));
      },
      credentials: true,
      methods: ['GET', 'POST'],
    },
  });

  // Handshake JWT authentication middleware
  io.use(async (socket: Socket, next) => {
    try {
      const authHeader = socket.handshake.headers?.authorization;
      const bearerToken =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : '';
      const cookies = parseCookieHeader(socket.handshake.headers?.cookie);
      const cookieToken = cookies[ACCESS_COOKIE_NAME] || '';
      const rawToken =
        (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token.trim()) ||
        bearerToken ||
        cookieToken;

      if (!rawToken) {
        return next(new Error('Authentication required'));
      }

      const decoded = verifyToken(rawToken);
      if (!decoded?.id) {
        return next(new Error('Invalid authentication token'));
      }

      const user = await prisma.user.findUnique({
        where: { id: decoded.id },
        select: {
          id: true,
          role: true,
          organizationId: true,
          departmentId: true,
          status: true,
        },
      });

      if (!user || user.status === 'suspended' || user.status === 'resigned' || user.status === 'deleted') {
        return next(new Error('User not found or inactive'));
      }

      socket.data.user = {
        id: user.id,
        role: user.role || '',
        organizationId: user.organizationId || null,
        departmentId: user.departmentId || null,
      } as SocketUser;

      return next();
    } catch {
      return next(new Error('Invalid or expired authentication token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const authUser = socket.data.user as SocketUser | undefined;
    if (!authUser) {
      socket.disconnect(true);
      return;
    }

    // Automatically join the user's own personal room
    socket.join(`user-${authUser.id}`);

    // Join organization room — only for the user's own organization
    socket.on('join-org', (organizationId: string) => {
      if (authUser.organizationId && organizationId === authUser.organizationId) {
        socket.join(`org-${organizationId}`);
      }
    });

    // Join role room — only for the user's own organization and role
    socket.on('join-role', (data: { organizationId?: string; role?: string }) => {
      if (
        data &&
        authUser.organizationId &&
        data.organizationId === authUser.organizationId &&
        data.role === authUser.role
      ) {
        socket.join(`org-${data.organizationId}-role-${data.role}`);
      }
    });

    // Join department room — only for the user's own organization and department
    socket.on('join-dept', (data: { organizationId?: string; departmentId?: string }) => {
      if (
        data &&
        authUser.organizationId &&
        authUser.departmentId &&
        data.organizationId === authUser.organizationId &&
        data.departmentId === authUser.departmentId
      ) {
        socket.join(`org-${data.organizationId}-dept-${data.departmentId}`);
      }
    });

    // Join user-specific room — only for the authenticated user's own ID
    socket.on('join-user', (userId: string) => {
      if (userId === authUser.id) {
        socket.join(`user-${userId}`);
      }
    });

    socket.on('disconnect', () => {
      // client disconnected
    });
  });

  return io;
};

export const getIO = (): Server => {
  if (!io) {
    throw new Error('Socket.io not initialized. Call initializeSocket first.');
  }
  return io;
};

// Helper functions to emit events
export const emitToOrganization = (organizationId: string, event: string, data: any) => {
  if (io) {
    io.to(`org-${organizationId}`).emit(event, data);
  }
};

export const emitToRole = (organizationId: string, role: string, event: string, data: any) => {
  if (io) {
    io.to(`org-${organizationId}-role-${role}`).emit(event, data);
  }
};

export const emitToDepartment = (
  organizationId: string,
  departmentId: string,
  event: string,
  data: any
) => {
  if (io) {
    io.to(`org-${organizationId}-dept-${departmentId}`).emit(event, data);
  }
};

export const emitToUser = (userId: string, event: string, data: any) => {
  if (io) {
    io.to(`user-${userId}`).emit(event, data);
  }
};
