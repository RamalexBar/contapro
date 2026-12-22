import { useState } from "react";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Input } from "../../../components/ui/Input";
import { Button } from "../../../components/ui/Button";
import { Alert } from "../../../components/ui/Alert";
import { ApiError } from "../../../lib/api-client";
import { changePassword } from "../api/auth.api";
import { useAuthStore } from "../hooks/useAuthStore";

/** Cambiar la propia contrasena (menu Configuracion, o clic en el nombre arriba a la derecha). */
export function ChangePasswordPage() {
  const user = useAuthStore((s) => s.user);
  const setSession = useAuthStore((s) => s.setSession);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(false);
    if (newPassword.length < 8) {
      setError("La contraseña nueva debe tener al menos 8 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("La contraseña nueva y la confirmación no coinciden.");
      return;
    }
    setLoading(true);
    try {
      const session = await changePassword(currentPassword, newPassword);
      // Sigue dentro con la sesion nueva; las demas (otros equipos) quedan cerradas.
      setSession(session.accessToken, session.refreshToken, user ?? session.user);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Error de conexión");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppLayout>
      <h1 className="mb-1 text-lg font-semibold text-slate-900">Cambiar contraseña</h1>
      <p className="mb-4 text-sm text-slate-500">{user?.fullName} · {user?.email}</p>
      <Card className="max-w-md">
        <form className="space-y-3" onSubmit={handleSubmit}>
          <Input label="Contraseña actual" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
          <Input label="Contraseña nueva (mínimo 8 caracteres)" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          <Input label="Repita la contraseña nueva" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
          {error && <Alert tone="danger">{error}</Alert>}
          {done && (
            <Alert tone="success">
              Contraseña cambiada. Sigue dentro en este equipo; en los demás equipos donde tenía la sesión abierta tendrá que entrar con la nueva.
            </Alert>
          )}
          <Button type="submit" loading={loading}>
            Cambiar contraseña
          </Button>
        </form>
      </Card>
    </AppLayout>
  );
}
