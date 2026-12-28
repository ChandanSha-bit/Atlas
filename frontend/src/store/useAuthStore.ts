import { create } from "zustand";
import { persist } from "zustand/middleware";

interface User {
  _id: string;
  name: string;
  email: string;
  role: string;
  subscriptionTier: string;
  energy: number;
  bio?: string;
  avatarUrl?: string;
  provider?: string;
  isVerified?: boolean;
  linkedAccounts?: { provider: string; providerId: string; linkedAt: string }[];
}

interface AuthState {
  user: User | null;
  token: string | null;
  refreshToken: string | null;
  setAuth: (user: User, token: string, refreshToken?: string | null) => void;
  logout: () => void;
  updateEnergy: (newEnergy: number) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      token: null,
      refreshToken: null,

      setAuth: (user, token, refreshToken) =>
        set((state) => ({
          user,
          token,
          refreshToken: refreshToken === undefined ? state.refreshToken : refreshToken,
        })),

      logout: () => set({ user: null, token: null, refreshToken: null }),

      updateEnergy: (newEnergy) =>
        set((state) => ({
          user: state.user ? { ...state.user, energy: newEnergy } : null,
        })),
    }),
    {
      name: "Atlas-auth-storage",
    }
  )
);
