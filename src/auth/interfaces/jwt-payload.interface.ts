export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string | null;
  emailVerified: boolean;
  role: {
    code: string;
    name: string;
  };
}

export interface AuthResponse {
  accessToken: string;
  user: AuthUser;
}

export interface SignupPendingResponse {
  requiresVerification: true;
  email: string;
  message: string;
}
