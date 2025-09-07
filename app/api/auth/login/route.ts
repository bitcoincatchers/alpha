/**
 * Login API endpoint with authentication and session management
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient, UserRole } from '@prisma/client';

const prisma = new PrismaClient();

// Login validation schema
const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional().default(false),
});

// JWT payload interface
interface JWTPayload {
  userId: string;
  email: string;
  role: UserRole;
  iat?: number;
  exp?: number;
}

// Generate JWT token
function generateToken(user: any, rememberMe: boolean = false): string {
  const payload: JWTPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
  };

  const secret = process.env.JWT_SECRET || 'mvp-jwt-secret-key-for-development';
  const expiresIn = rememberMe ? '30d' : '1d'; // 30 days if remember me, 1 day otherwise

  return jwt.sign(payload, secret, { expiresIn });
}

// Get redirect path based on user role
function getRedirectPath(role: UserRole): string {
  switch (role) {
    case UserRole.TYPE1:
      return '/dashboard/channel-owner';
    case UserRole.TYPE2:
      return '/dashboard/trader';
    case UserRole.TYPE3:
      return '/dashboard/admin';
    default:
      return '/dashboard';
  }
}

// MVP simulation for development without database
async function simulateMvpLogin(email: string, password: string, rememberMe: boolean) {
  // Simulate some common test accounts
  const testAccounts = [
    {
      id: 'mvp_user_1',
      email: 'channel@test.com',
      role: UserRole.TYPE1,
      password: 'TestPass123!',
      channelTitle: 'Test Trading Channel'
    },
    {
      id: 'mvp_user_2', 
      email: 'trader@test.com',
      role: UserRole.TYPE2,
      password: 'TestPass123!',
      walletAddress: 'mvp_wallet_simulation'
    },
    {
      id: 'mvp_user_3',
      email: 'admin@test.com', 
      role: UserRole.TYPE3,
      password: 'TestPass123!',
      adminProfile: 'mvp_admin_simulation'
    },
    {
      id: 'mvp_user_4',
      email: 'test@example.com',
      role: UserRole.TYPE1, 
      password: 'TestPass123!',
      channelTitle: 'Alpha MVP Test'
    }
  ];

  // Find matching test account
  const account = testAccounts.find(acc => acc.email === email);
  
  if (!account) {
    return {
      success: false,
      error: 'No account found with this email address. Please register first.',
      status: 404
    };
  }

  if (account.password !== password) {
    return {
      success: false,
      error: 'Invalid password. Please check your credentials.',
      status: 401
    };
  }

  // Generate token for MVP simulation
  const token = generateToken(account, rememberMe);
  const redirectPath = getRedirectPath(account.role);

  return {
    success: true,
    data: {
      token,
      user: {
        id: account.id,
        email: account.email,
        role: account.role,
      },
      redirectPath,
      message: `Login successful! Welcome back. (MVP Demo Mode)`,
    }
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, password, rememberMe } = loginSchema.parse(body);

    // Check if we're in MVP mode (no database connection)
    const isMvpMode = process.env.DATABASE_URL?.includes('localhost') || process.env.NODE_ENV === 'development';
    
    if (isMvpMode) {
      // MVP mode - simulate login
      const result = await simulateMvpLogin(email, password, rememberMe);
      
      if (!result.success) {
        return NextResponse.json(
          { error: result.error },
          { status: result.status }
        );
      }

      return NextResponse.json(result.data);
    }

    // Production mode - use real database
    try {
      // Find user by email
      const user = await prisma.user.findUnique({
        where: { email },
        include: {
          adminProfile: true,
          ownedChannels: {
            select: { id: true, title: true, telegramChannelId: true }
          },
          wallet: {
            select: { publicKey: true }
          }
        }
      });

      if (!user) {
        return NextResponse.json(
          { error: 'No account found with this email address. Please register first.' },
          { status: 404 }
        );
      }

      // Verify password
      if (!user.passwordHash) {
        return NextResponse.json(
          { error: 'Account setup incomplete. Please contact support.' },
          { status: 400 }
        );
      }

      const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
      
      if (!isPasswordValid) {
        return NextResponse.json(
          { error: 'Invalid password. Please check your credentials.' },
          { status: 401 }
        );
      }

      // Generate JWT token
      const token = generateToken(user, rememberMe);
      const redirectPath = getRedirectPath(user.role);

      // Prepare user data (exclude sensitive information)
      const userData = {
        id: user.id,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        // Include role-specific data
        ...(user.role === UserRole.TYPE1 && { 
          channels: user.ownedChannels 
        }),
        ...(user.role === UserRole.TYPE2 && { 
          walletAddress: user.wallet?.publicKey 
        }),
        ...(user.role === UserRole.TYPE3 && { 
          adminProfile: user.adminProfile 
        }),
      };

      return NextResponse.json({
        success: true,
        message: 'Login successful! Welcome back.',
        token,
        user: userData,
        redirectPath,
      });

    } catch (dbError) {
      console.error('Database error during login:', dbError);
      
      // Fallback to MVP simulation if database fails
      const result = await simulateMvpLogin(email, password, rememberMe);
      
      if (!result.success) {
        return NextResponse.json(
          { error: result.error },
          { status: result.status }
        );
      }

      return NextResponse.json({
        ...result.data,
        message: result.data.message + ' (Database connection failed, using MVP simulation)'
      });
    }

  } catch (error) {
    console.error('Login error:', error);
    
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { 
          error: 'Validation failed', 
          details: error.errors.map(e => ({ field: e.path.join('.'), message: e.message }))
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { 
        error: 'Login failed. Please try again.',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}

// Token verification endpoint (for checking if user is logged in)
export async function GET(request: NextRequest) {
  try {
    const authHeader = request.headers.get('Authorization');
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'No valid token provided' },
        { status: 401 }
      );
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix
    const secret = process.env.JWT_SECRET || 'mvp-jwt-secret-key-for-development';

    try {
      const payload = jwt.verify(token, secret) as JWTPayload;
      
      return NextResponse.json({
        valid: true,
        user: {
          userId: payload.userId,
          email: payload.email,
          role: payload.role,
        }
      });

    } catch (jwtError) {
      return NextResponse.json(
        { error: 'Invalid or expired token' },
        { status: 401 }
      );
    }

  } catch (error) {
    console.error('Token verification error:', error);
    
    return NextResponse.json(
      { error: 'Token verification failed' },
      { status: 500 }
    );
  }
}