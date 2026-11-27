import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import axiosClient, { onSessionExpired } from "../lib/axiosClient";
import { clearTokens, getAccessToken, getRefreshToken, saveTokens } from "../lib/tokenStorage";

export type ChatDeskUser = {
  user_id: number;
  email: string;
  first_name: string;
  last_name: string;
  role: "student" | "superadmin" | "office_admin";
  course: string | null;
  school_id: string | null;
  is_email_verified: boolean;
  profile_picture: string | null;
  created_at: string;
};

type RegisterPayload = {
  first_name: string;
  last_name: string;
  school_id: string;
  email: string;
  password: string;
  course: string;
  privacy_consent: boolean;
  // The 6-digit code emailed by requestSignupCode (step 2 only).
  code?: string;
};

type AuthContextValue = {
  currentUser: ChatDeskUser | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<ChatDeskUser>;
  register: (payload: RegisterPayload) => Promise<ChatDeskUser>;
  // Sign-up step 1: checks the details and emails a 6-digit code.
  requestSignupCode: (payload: RegisterPayload) => Promise<{ message: string; dev_code?: string }>;
  logout: () => Promise<void>;
  updateCurrentUser: (partial: Partial<ChatDeskUser>) => void;
  // True after a session died on its own (not a manual logout), so the
  // login screen can say why the student is back there.
  sessionExpired: boolean;
  // True when a saved session turned out to be a staff account (e.g. its
  // role was changed) - the login screen shows STAFF_ACCOUNT_MESSAGE.
  staffSignedOut: boolean;
};

// Admins and office staff use the web dashboard; the server only lets
// student accounts chat, open tickets, etc.
export const STAFF_ACCOUNT_MESSAGE =
  "This app is for students. Admins and office staff, please use the ChatDesk admin dashboard.";

export class StaffAccountError extends Error {
  constructor() {
    super(STAFF_ACCOUNT_MESSAGE);
    this.name = "StaffAccountError";
  }
}

const isStudent = (user: ChatDeskUser | null | undefined) => user?.role === "student";

// Ends a staff session the app just received (best effort - it isn't kept).
function signOutStaffSession(access: string, refresh: string) {
  axiosClient
    .post("/auth/logout/", { refresh }, { headers: { Authorization: `Bearer ${access}` } })
    .catch(() => {});
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<ChatDeskUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [staffSignedOut, setStaffSignedOut] = useState(false);

  useEffect(() => {
    onSessionExpired(() => {
      setCurrentUser((prev) => {
        if (prev) setSessionExpired(true);
        return null;
      });
    });
    return () => onSessionExpired(null);
  }, []);

  useEffect(() => {
    (async () => {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        setIsLoading(false);
        return;
      }
      try {
        const { data } = await axiosClient.get<ChatDeskUser>("/auth/me/");
        if (isStudent(data)) {
          setCurrentUser(data);
        } else {
          const refreshToken = await getRefreshToken();
          await clearTokens();
          if (refreshToken) signOutStaffSession(accessToken, refreshToken);
          setStaffSignedOut(true);
        }
      } catch {
        await clearTokens();
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const login = async (email: string, password: string) => {
    const { data } = await axiosClient.post("/auth/login/", { email, password });
    if (!isStudent(data.user)) {
      signOutStaffSession(data.access, data.refresh);
      throw new StaffAccountError();
    }
    await saveTokens(data.access, data.refresh);
    setSessionExpired(false);
    setStaffSignedOut(false);
    setCurrentUser(data.user);
    return data.user as ChatDeskUser;
  };

  const requestSignupCode = async (payload: RegisterPayload) => {
    const { data } = await axiosClient.post("/auth/register/request-code/", payload);
    return data as { message: string; dev_code?: string };
  };

  const register = async (payload: RegisterPayload) => {
    const { data } = await axiosClient.post("/auth/register/", payload);
    await saveTokens(data.access, data.refresh);
    setSessionExpired(false);
    setCurrentUser(data.user);
    return data.user as ChatDeskUser;
  };

  const logout = async () => {
    const refreshToken = await getRefreshToken();
    try {
      if (refreshToken) {
        await axiosClient.post("/auth/logout/", { refresh: refreshToken });
      }
    } catch {
      // Best-effort: still clear the local session even if the backend
      // couldn't blacklist the token (e.g. it's already expired/invalid).
    } finally {
      await clearTokens();
      setCurrentUser(null);
    }
  };

  const updateCurrentUser = (partial: Partial<ChatDeskUser>) => {
    setCurrentUser((prev) => (prev ? { ...prev, ...partial } : prev));
  };

  return (
    <AuthContext.Provider
      value={{ currentUser, isLoading, login, register, requestSignupCode, logout, updateCurrentUser, sessionExpired, staffSignedOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
