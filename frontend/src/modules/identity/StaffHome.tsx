import { Link } from "react-router-dom";
import { useSession } from "../../shared/session";
import { useRemote, RequestFailure } from "../academic-performance/remote";
import { loadStaffContext } from "./staffContext";
import "../academic-performance/performance.css";
import { TeacherNext } from "./TeacherNext";
import { Button } from "../../components/ui/button";
import { formatSemesterLabel } from "../academic-performance/model";
import { PageHeader } from "../../components/ui/primitives";
import { pointAssignments } from "../academic-performance/PointsEditor";
export function StaffHome() {
  const { session } = useSession();
  const context = useRemote(session?.userId ?? "", loadStaffContext);
  const canFillJournal = !!context.data?.roles.includes("Teacher")
    && context.data.assignments.length > 0
    && !!session?.permissions.some(p => p.permission === "journal.write");
  const canEditPoints = pointAssignments(context.data).length > 0;
  return <div className="performance-staff">
    <PageHeader title={`Здравствуйте, ${session?.displayName ?? ""}`} description="Кабинет преподавателя" />
    {context.error ? <RequestFailure error={context.error} retry={context.retry} title="Не удалось загрузить рабочее место" /> : !context.data ? <p role="status">Загружаем назначения…</p> : <>
      {context.data.roles.includes("Teacher") && <TeacherNext />}
      {(canFillJournal || canEditPoints) && <section className="academic-panel"><h2>Задачи</h2><div className="staff-links">
        {canFillJournal && <Button asChild><Link to="/staff/academic-performance?view=journal">Открыть журнал занятий</Link></Button>}
        {canFillJournal && <Button asChild variant="outline"><Link to="/staff/academic-performance?view=finals">Итоговые оценки</Link></Button>}
        {canEditPoints && <Button asChild variant="outline"><Link to="/staff/academic-performance?view=points">Баллы</Link></Button>}
      </div></section>}
      <section className="academic-panel"><h2>Мои группы и дисциплины</h2>
        {!context.data.groups.length && <p className="muted">Группы пока не назначены. Обратитесь к администратору университета.</p>}
        {context.data.groups.map(group => <div className="staff-assignment" key={group.id}><h3>{group.name}</h3>
          {context.data?.roles.includes("Teacher") && session?.permissions.some(p => p.permission === "journal.write") && context.data?.assignments.filter(a => a.groupId === group.id).map(a => <p key={a.id}><Link to={"/staff/academic-performance?" + new URLSearchParams({ view: "journal", course: a.courseId })}>{a.courseName} · {formatSemesterLabel(a.semesterId)}</Link></p>)}
        </div>)}
      </section>
    </>}
  </div>;
}
