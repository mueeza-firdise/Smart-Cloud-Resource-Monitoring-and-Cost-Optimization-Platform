import type {NextFunction, Request, Response} from 'express';
import type {DecodedIdToken} from 'firebase-admin/auth';
import {adminAuth} from '../lib/firebase-admin.ts';
import {getOrCreateUser} from '../db/users.ts';

export interface AuthenticatedDbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: AuthenticatedDbUser;
}

const VALID_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Unauthorized: Missing bearer token.'});
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.length > 8192) {
    res.status(401).json({error: 'Unauthorized: Invalid bearer token.'});
    return;
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);

    if (!VALID_UID_REGEX.test(decodedToken.uid)) {
      res.status(401).json({error: 'Unauthorized: Invalid account identifier.'});
      return;
    }

    if (decodedToken.email_verified !== true || typeof decodedToken.email !== 'string' || !decodedToken.email.trim()) {
      res.status(403).json({
        error: 'Forbidden: Verified account email is required to access CloudScale ML APIs.',
      });
      return;
    }

    const email = decodedToken.email.trim().slice(0, 254);
    const displayName =
      typeof decodedToken.name === 'string' && decodedToken.name.trim()
        ? decodedToken.name.trim().slice(0, 100)
        : email.split('@')[0];

    req.user = decodedToken;

    const dbUser = await getOrCreateUser(decodedToken.uid, email, displayName);
    req.dbUser = {
      id: dbUser.id,
      uid: dbUser.uid,
      email: dbUser.email,
      displayName: dbUser.displayName,
      role: dbUser.role,
    };

    next();
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Token verification failed';
    console.error('Auth middleware rejected request:', reason);
    res.status(401).json({error: 'Unauthorized: Invalid or expired session token.'});
  }
};

export const requireFirebaseUserAllowUnverified = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Unauthorized: Missing bearer token.'});
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.length > 8192) {
    res.status(401).json({error: 'Unauthorized: Invalid bearer token.'});
    return;
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    if (!VALID_UID_REGEX.test(decodedToken.uid)) {
      res.status(401).json({error: 'Unauthorized: Invalid account identifier.'});
      return;
    }
    if (typeof decodedToken.email !== 'string' || !decodedToken.email.trim()) {
      res.status(400).json({error: 'Account email is missing.'});
      return;
    }
    req.user = decodedToken;
    next();
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Token verification failed';
    console.error('Unverified-allowed auth check rejected request:', reason);
    res.status(401).json({error: 'Unauthorized: Invalid or expired session token.'});
  }
};

