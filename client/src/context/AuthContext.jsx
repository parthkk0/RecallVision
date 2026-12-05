import { createContext, useContext, useEffect, useState } from "react";
import api from "../services/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem("rv_token");
    if (!token) {
      setChecking(false);
      return;
    }

    api.get("/auth/me")
      .then((response) => setUser(response.data.user))
      .catch(() => {
        localStorage.removeItem("rv_token");
        setUser(null);
      })
      .finally(() => setChecking(false));
  }, []);

  const login = async (credentials) => {
    const response = await api.post("/auth/login", credentials);
    localStorage.setItem("rv_token", response.data.token);
    setUser(response.data.user);
  };

  const register = async (details) => {
    const response = await api.post("/auth/register", details);
    localStorage.setItem("rv_token", response.data.token);
    setUser(response.data.user);
  };

  const updateUser = (updatedUser) => {
    setUser((current) => ({ ...current, ...updatedUser }));
  };

  const logout = () => {
    localStorage.removeItem("rv_token");
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, checking, login, register, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
