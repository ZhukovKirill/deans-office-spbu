import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { LoaderCircle } from "lucide-react";
import { Button } from "../../components/ui/button";
import { PasswordField, TextField } from "../../components/ui/primitives";
import { Brand } from "../../shared/brand";
import { api, ApiError, type Session } from "../../shared/api";
import { useSession } from "../../shared/session";
import { localAccounts } from "./localAccounts";
import { setTabLoginPending } from "./tabAccount";
const destination = (s: Session | null | undefined) =>
  s?.areas.includes("student")
    ? "/student"
    : s?.areas.includes("staff")
      ? "/staff"
      : null;
export function Login() {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [visible, setVisible] = useState(false);
  const [fields, setFields] = useState({ username: "", password: "" });
  const lock = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const [params] = useSearchParams();
  const location = useLocation();
  const expired = location.state?.expired || params.get("expired") === "1";
  const role = location.state?.role ?? params.get("role");
  const requestedRole: "student" | "staff" | undefined = role === "student" || role === "staff" ? role : undefined;
  const roleLabel = requestedRole === "student" ? "студента" : requestedRole === "staff" ? "преподавателя" : null;
  const navigate = useNavigate();
  const { session, accountChanged, refresh, logout } = useSession();
  useEffect(() => {
    const to = destination(session);
    if (to && !expired && !accountChanged) navigate(to, { replace: true });
  }, [session, navigate, expired, accountChanged]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current) return;
    const data = new FormData(e.currentTarget),
      username = String(data.get("username")).trim(),
      password = String(data.get("password"));
    const errors = {
      username: !username
        ? "Введите логин"
        : !localAccounts && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username)
          ? "Введите электронную почту"
          : "",
      password: !password ? "Введите пароль" : "",
    };
    setFields(errors);
    setError("");
    if (errors.username || errors.password) {
      form.current
        ?.querySelector<HTMLInputElement>(
          errors.username ? "#username" : "#password",
        )
        ?.focus();
      return;
    }
    lock.current = true;
    setTabLoginPending(true);
    setBusy(true);
    try {
      await api.login(username, password, requestedRole);
      const current = await refresh(true);
      const to = requestedRole && current?.areas.includes(requestedRole) ? "/" + requestedRole : destination(current);
      if (to) navigate(to);
      else
        setError(
          "Для учётной записи нет доступного кабинета. Обратитесь к администратору.",
        );
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.status === 401
            ? "Не удалось войти. Проверьте логин и пароль"
            : "Не удалось выполнить вход. Попробуйте ещё раз."
          : "Не удалось связаться с сервером. Попробуйте ещё раз",
      );
    } finally {
      setTabLoginPending(false);
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="auth-layout">
      <section className="auth-panel">
        <div className="auth-masthead"><Brand /></div>
        <form key={requestedRole} ref={form} onSubmit={submit} autoComplete="off" noValidate aria-busy={busy}>
          <h1>{roleLabel ? `Вход для ${roleLabel}` : "Вход в кабинет"}</h1>
          {expired && <p role="status">Сеанс завершён. Войдите снова</p>}
          <TextField
            id="username"
            name="username"
            label="Логин"
            description={localAccounts ? undefined : "Электронная почта"}
            type={localAccounts ? "text" : "email"}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={256}
            aria-label={localAccounts ? undefined : "Логин — Электронная почта"}
            error={fields.username}
          />
          <PasswordField
            id="password"
            name="password"
            label="Пароль"
            autoComplete="off"
            required
            maxLength={256}
            error={fields.password}
            visible={visible}
            onToggleVisibility={() => setVisible(!visible)}
          />
          {error && (
            <p role="alert" className="field-error">
              {error}
            </p>
          )}
          <Button pending={busy} className="auth-submit">
            {busy && <LoaderCircle aria-hidden="true" />}
            {busy ? "Входим…" : "Войти"}
          </Button>
          {session && !destination(session) && (
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void logout().catch(() =>
                  setError("Не удалось выйти. Попробуйте ещё раз."),
                )
              }
            >
              Выйти из учётной записи
            </Button>
          )}
        </form>
        <nav className="auth-links" aria-label="Помощь со входом">
          <Link to="/">← Выбрать роль</Link>
          <Link to="/contacts">Помощь со входом</Link>
        </nav>
      </section>
    </main>
  );
}
