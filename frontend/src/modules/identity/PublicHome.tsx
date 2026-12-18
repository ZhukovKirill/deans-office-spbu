import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CalendarDays, CircleHelp, GraduationCap, Presentation } from "lucide-react";
import { Brand } from "../../shared/brand";
import { Button } from "../../components/ui/button";
import { PageHeader } from "../../components/ui/primitives";
import { localAccounts } from "./localAccounts";
import "./PublicHome.css";

export function PublicLayout({ children, infoActions }: { children: ReactNode; infoActions?: ReactNode }) {
  return (
    <div className="public-page">
      <a className="skip-link" href="#public-main">К содержимому</a>
      <header className="public-header">
        <div className="public-container">
          <Brand />
          {infoActions && <nav aria-label="Публичная информация">{infoActions}</nav>}
        </div>
      </header>
      <div className="public-container public-content">{children}</div>
    </div>
  );
}

const roles = [
  { id: "student", title: "Студент", icon: GraduationCap, description: "Расписание занятий, успеваемость, заявки и уведомления", action: "Войти как студент" },
  { id: "staff", title: "Преподаватель", icon: Presentation, description: "Учебные группы, расписание, журнал и итоговые оценки", action: "Войти как преподаватель" },
] as const;

export function PublicHome() {
  return (
    <PublicLayout infoActions={<>
      <Link className="public-info-action" to="/schedule"><CalendarDays aria-hidden="true" />Расписание без входа</Link>
      <Link className="public-info-action" to="/contacts"><CircleHelp aria-hidden="true" />Помощь</Link>
    </>}>
      <main id="public-main" className="public-main">
        <h1>Вход в личный кабинет</h1>
        <section className="role-grid" aria-label="Выберите роль">
          {roles.map(({ id, title, icon: Icon, description, action }) => (
            <article key={id} className="role-card">
              <Icon className="role-icon" strokeWidth={1.5} aria-hidden="true" />
              <h2>{title}</h2>
              <p>{description}</p>
              <Button asChild className="role-action">
                <Link to={"/login?role=" + id}>{action}<ArrowRight aria-hidden="true" /></Link>
              </Button>
            </article>
          ))}
        </section>
      </main>
    </PublicLayout>
  );
}

export function ContactsPage() {
  const accounts = localAccounts;
  return <PublicLayout infoActions={<Link className="public-info-action" to="/">На главную</Link>}>
    <main id="public-main" className="help-main">
      <PageHeader title="Помощь со входом" />
      <section className="public-information">
        <h2>Как войти в кабинет</h2>
        {accounts ? (
          <>
            <p>Выберите роль и введите указанные для неё логин и пароль.</p>
            <dl className="access-list">
              {roles.map(({ id, title }) => (
                <div key={id}>
                  <dt><Link to={"/login?role=" + id}>{title}</Link></dt>
                  <dd>Логин <code>{accounts[id].login}</code></dd>
                  <dd>Пароль <code>{accounts[id].password}</code></dd>
                </div>
              ))}
            </dl>
          </>
        ) : <p>Выберите свою роль на главной странице. Введите электронную почту и пароль, затем нажмите «Войти».</p>}
        <Link to="/">Выбрать роль</Link>
      </section>
      <section className="public-information">
        <h2>Как посмотреть расписание</h2>
        <p>Найдите группу или преподавателя в общем каталоге. Вход в кабинет для этого не требуется.</p>
        <Link to="/schedule">Открыть расписание</Link>
      </section>
    </main>
  </PublicLayout>;
}
