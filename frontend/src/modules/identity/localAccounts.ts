/// <reference types="vite/client" />

// These public credentials are supplied by compose.local.yaml only.
const local = import.meta.env.DEV && ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
const student: string | undefined = import.meta.env.VITE_LOCAL_STUDENT_PASSWORD;
const teacher: string | undefined = import.meta.env.VITE_LOCAL_TEACHER_PASSWORD;

export const localAccounts = local && student && teacher ? {
  student: { login: "student", password: student },
  staff: { login: "teacher", password: teacher },
} : undefined;
