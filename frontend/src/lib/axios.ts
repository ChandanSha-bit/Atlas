import axios, {
  AxiosError,
  type InternalAxiosRequestConfig,
} from "axios";
import { useAuthStore } from "@/store/useAuthStore";

const baseURL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

const api = axios.create({
  baseURL,
  headers: {
    "Content-Type": "application/json",
  },
});

// Attach the access token to every API request.
api.interceptors.request.use(
  (config) => {
    const token = useAuthStore.getState().token;
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

interface RetryableConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

interface RefreshResponse {
  token?: string;
  refreshToken?: string;
  user?: Parameters<ReturnType<typeof useAuthStore.getState>["setAuth"]>[0];
}

let refreshPromise: Promise<string | null> | null = null;

/**
 * Rotates the refresh token and updates the auth store. Safe to call from
 * multiple places at once because concurrent calls share one request.
 */
export const refreshSession = async (): Promise<string | null> => {
  if (refreshPromise) return refreshPromise;

  const refreshToken = useAuthStore.getState().refreshToken;
  if (!refreshToken) return null;

  refreshPromise = (async () => {
    try {
      const response = await axios.post<RefreshResponse>(
        `${baseURL}/auth/refresh`,
        { refreshToken }
      );
      const { token, refreshToken: newRefreshToken, user } = response.data;
      if (!token || !user) {
        useAuthStore.getState().logout();
        return null;
      }
      useAuthStore.getState().setAuth(user, token, newRefreshToken ?? null);
      return token;
    } catch {
      useAuthStore.getState().logout();
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
};

const isAuthEndpoint = (url?: string): boolean =>
  Boolean(
    url &&
      (url.includes("/auth/login") ||
        url.includes("/auth/register") ||
        url.includes("/auth/refresh") ||
        url.includes("/auth/logout"))
  );

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalConfig = error.config as RetryableConfig | undefined;

    if (
      error.response?.status === 401 &&
      originalConfig &&
      !originalConfig._retry &&
      !isAuthEndpoint(originalConfig.url)
    ) {
      const refreshToken = useAuthStore.getState().refreshToken;
      if (refreshToken) {
        originalConfig._retry = true;
        const newToken = await refreshSession();
        if (newToken) {
          originalConfig.headers.Authorization = `Bearer ${newToken}`;
          return api(originalConfig);
        }
      }
    }

    return Promise.reject(error);
  }
);

export const isTokenExpired = (token: string | null): boolean => {
  if (!token) return true;
  try {
    const payload = token.split(".")[1];
    if (!payload) return true;
    const decoded = JSON.parse(
      atob(payload.replace(/-/g, "+").replace(/_/g, "/"))
    ) as { exp?: number };
    if (!decoded.exp) return false;
    return decoded.exp * 1000 <= Date.now() + 5000;
  } catch {
    return false;
  }
};

export default api;
