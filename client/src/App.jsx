
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";

import AuthScreen from "./components/AuthScreen";
import Dashboard from "./components/Dashboard";

function AppContent() {
  const { user, checking } = useAuth();

  if (checking) {
    return (
      <div className="rv-app grid min-h-screen place-items-center">
        <p className="rv-muted">Loading RecallVision...</p>
      </div>
    );
  }

  return user ? <Dashboard /> : <AuthScreen />;
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ThemeProvider>
  );
}
