import { test, expect } from "./test";
import ExcelJS from "exceljs";
test("server catalog opens permitted groups and teachers",async({page},testInfo)=>{
  await page.route("**/api/identity/session",r=>r.fulfill({json:{userId:"teacher",universityId:"demo",displayName:"Тестовый преподаватель",roles:["Staff","Teacher"],permissions:[{permission:"schedule.write",groupId:"group"},{permission:"grades.read",groupId:"group"}],areas:["staff"]}}));
  await page.route("**/api/schedule/catalog",r=>r.fulfill({json:{groups:[{id:"group",name:"ИВТ-401"}],teachers:[{id:"teacher",name:"Тестовый преподаватель"}]}}));
  await page.route("**/api/schedule/catalog/events?*",r=>r.fulfill({json:[]}));
  await page.goto("/staff/schedule/catalog");
  await expect(page.getByRole("heading",{name:"Все расписания",exact:true})).toBeVisible();
  await expect(page.getByRole("link",{name:"ИВТ-401",exact:true})).toHaveAttribute("href","/staff/schedule/groups/group");
  for(const width of [360,1280]){await page.setViewportSize({width,height:900});await page.screenshot({path:testInfo.outputPath("server-catalog-"+width+".png"),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();}
  await page.getByLabel("Поиск преподавателя").fill("несуществующий");
  await expect(page.getByText("Преподаватели не найдены.",{exact:true})).toBeVisible();
  await page.getByLabel("Поиск преподавателя").fill("тестовый");
  await page.getByRole("link",{name:"Тестовый преподаватель",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Тестовый преподаватель",exact:true})).toBeVisible();
  await page.goto("/staff/schedule/catalog");
  await page.getByRole("link",{name:"ИВТ-401",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Расписание группы ИВТ-401",exact:true})).toBeVisible();
});
test("staff dashboard shows named assignments and real next lesson",async ({page},testInfo)=>{
  await page.route("**/api/identity/session",r=>r.fulfill({json:{userId:"teacher",universityId:"demo",displayName:"Тестовый преподаватель",roles:["Staff","Teacher"],permissions:[{permission:"grades.read",groupId:"group"},{permission:"schedule.write",groupId:"group"},{permission:"journal.write",groupId:"group"}],areas:["staff"]}}));
  await page.route("**/api/identity/staff-context",r=>r.fulfill({json:{roles:["Teacher"],groups:[{id:"group",name:"ИВТ-401",actions:["grades.read"]}],assignments:[{id:"assignment",courseId:"course",groupId:"group",semesterId:"2026-autumn",courseName:"Базы данных"}]}}));
  await page.route("**/api/schedule/teacher/context",r=>r.fulfill({json:{teacherId:"teacher",teacherName:"Тестовый преподаватель",timeZone:"Europe/Moscow",isDemo:true}}));
  await page.route("**/api/schedule/teacher/mine?*",r=>r.fulfill({json:{timeZone:"Europe/Moscow",events:[{id:"lesson",title:"Базы данных",startsAt:new Date(Date.now()+3600000).toISOString(),endsAt:new Date(Date.now()+7200000).toISOString(),status:"scheduled",groupName:"ИВТ-401",room:"101"}]}}));
  await page.goto("/staff");
  await expect(page.getByRole("heading",{name:"Ближайшее занятие"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Базы данных",exact:true})).toBeVisible();
  await expect(page.getByRole("link",{name:"Базы данных · Осень 2026"})).toHaveAttribute("href","/staff/academic-performance?view=journal&course=course");
  for(const width of [360,1280]) {await page.setViewportSize({width,height:900});await page.screenshot({path:testInfo.outputPath("staff-dashboard-"+width+".png"),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();}
});
test("journal matrix lets teachers record attendance, multiple pluses and control scores", async ({ page }, testInfo) => {
  await page.route("**/api/identity/session", r => r.fulfill({ json: { userId:"teacher", universityId:"demo", displayName:"Тестовый преподаватель", roles:["Staff","Teacher"], permissions:[{permission:"grades.read",groupId:"group"},{permission:"grades.write",groupId:"group"},{permission:"journal.write",groupId:"group"}], areas:["staff"] } }));
  await page.route("**/api/identity/csrf", r => r.fulfill({ json:{token:"test"} }));
  await page.route("**/api/identity/staff-context", r => r.fulfill({ json: { roles:["Teacher"], groups:[{id:"group",name:"ИВТ-401",actions:["grades.read","journal.write"]}],assignments:[{id:"assignment",courseId:"course",groupId:"group",semesterId:"2026-autumn",courseName:"Базы данных"}] } }));
  const rows = [
    { studentId:"student", fullName:"Тестовый Студент", grade:null, attendance:"unmarked", correctionReason:null },
    { studentId:"graded", fullName:"Уже оценён", grade:4, attendance:"present", correctionReason:null },
  ];
  await page.route("**/api/academic-performance/staff/courses/course/journal", r => r.fulfill({ json:{courseId:"course",courseName:"Базы данных",groupId:"group",semesterId:"2026-autumn",canGrade:true,scores:[],lessons:[{lessonId:"lesson",startsAt:"2026-11-10T09:00:00Z",subject:"Практическая работа",isCancelled:false,canEdit:true,readOnlyReason:null,version:0,rows},{lessonId:"cancelled",startsAt:"2026-11-11T09:00:00Z",subject:"Отменённая пара",isCancelled:true,canEdit:false,readOnlyReason:"Занятие отменено.",version:0,rows}]} }));
  let planBody: unknown;
  await page.route("**/api/academic-performance/staff/courses/course/points-plan", r => {
    if (r.request().method() === "PUT") planBody = r.request().postDataJSON();
    return r.fulfill({json:{courseId:"course",version:1,components:[{id:"control",name:"Контрольная",kind:"assessment",maximum:20,isAttendance:false,date:"2026-11-10"},{id:"final",name:"Экзамен",kind:"final",maximum:80,isAttendance:false}]}});
  });
  let savedBody: unknown;
  await page.route("**/api/academic-performance/staff/lessons/lesson/journal", async r => { savedBody = r.request().postDataJSON(); await r.fulfill({status:204}); });
  let savedScore: unknown;
  await page.route("**/api/academic-performance/staff/students/student/courses/course/points/control", r => { savedScore = r.request().postDataJSON(); return r.fulfill({status:204}); });
  await page.goto("/staff/academic-performance?view=journal&course=course");
  await expect(page.getByRole("table", { name:"Посещение и работа на уроке" })).toBeVisible();
  await expect(page.getByLabel("Оценка Тестовый Студент, 10.11")).toHaveCount(0);
  await page.getByLabel("Посещаемость Тестовый Студент, 10.11").selectOption("present");
  await expect(page.getByLabel("Посещаемость Тестовый Студент, 10.11")).toHaveValue("present");
  expect(savedBody).toMatchObject({ version:0, rows:[{studentId:"student",grade:null,attendance:"present",plusCount:0}] });
  await page.getByLabel("Добавить плюс Тестовый Студент, 10.11").click();
  await expect(page.getByLabel("Количество плюсов Тестовый Студент, 10.11")).toHaveValue("1");
  await page.getByLabel("Добавить плюс Тестовый Студент, 10.11").click();
  await expect(page.getByLabel("Количество плюсов Тестовый Студент, 10.11")).toHaveValue("2");
  expect(savedBody).toMatchObject({ version:2,rows:[{studentId:"student",grade:null,attendance:"present",plusCount:2}] });
  const score = page.getByLabel("Баллы: Тестовый Студент, Контрольная", {exact:true});
  await score.fill("17"); await score.press("Enter");
  await expect.poll(() => savedScore).toEqual({points:17,version:0,planVersion:1});
  for (const width of [360,1280]) { await page.setViewportSize({width,height:900}); await page.screenshot({path:testInfo.outputPath("journal-matrix-"+width+".png"),fullPage:true}); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy(); }
  await page.getByText("Настроить правила оценивания", {exact:true}).click();
  await page.getByLabel("Дата: Контрольная").fill("2026-11-12");
  await page.getByRole("button",{name:"Сохранить план баллов"}).click();
  await expect.poll(() => planBody).toMatchObject({version:1,components:[{id:"control",date:"2026-11-12",maximum:20},{id:"final",maximum:80}]});
});
test("journal Excel template round trips attendance and work marks", async ({ page }, testInfo) => {
  await page.route("**/api/identity/session", r => r.fulfill({ json: { userId: "teacher", universityId: "demo", displayName: "Преподаватель", roles: ["Staff", "Teacher"], permissions: [{ permission: "journal.write", groupId: "group" }, { permission: "grades.read", groupId: "group" }, { permission: "grades.write", groupId: "group" }], areas: ["staff"] } }));
  await page.route("**/api/identity/staff-context", r => r.fulfill({ json: { roles: ["Teacher"], groups: [{ id: "group", name: "ЦД-101", actions: ["journal.write"] }], assignments: [{ id: "assignment", courseId: "course", groupId: "group", semesterId: "2026-autumn", courseName: "Базы данных" }] } }));
  await page.route("**/api/identity/csrf", r => r.fulfill({ json: { token: "test" } }));
  await page.route("**/api/academic-performance/staff/courses/course/points-plan", r => r.fulfill({ json: { courseId: "course", version: 1, components: [{ id: "a", name: "Контрольная", kind: "assessment", maximum: 100, isAttendance: false, date: "2026-12-10" }] } }));
  await page.route("**/api/academic-performance/staff/courses/course/journal", r => r.fulfill({ json: { courseId: "course", courseName: "Базы данных", groupId: "group", semesterId: "2026-autumn", canGrade: true, scores: [], lessons: [{ lessonId: "lesson", startsAt: "2026-11-10T09:00:00Z", subject: "Практика", isCancelled: false, canEdit: true, readOnlyReason: null, version: 3, rows: [{ studentId: "student", fullName: "Тестовый Студент", grade: 4, attendance: "unmarked", correctionReason: null, activity: "unmarked" }] }] } }));
  let imported: unknown;
  await page.route("**/api/academic-performance/staff/courses/course/journal/import", r => { imported = r.request().postDataJSON(); return r.fulfill({ status: 204 }); });
  await page.goto("/staff/academic-performance?view=journal&course=course");
  await expect(page.getByText("Не влияет на оценку", { exact: false })).toHaveCount(2);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Скачать форму Excel" }).click()]);
  const path = testInfo.outputPath("journal.xlsx");
  await download.saveAs(path);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  const journal = workbook.getWorksheet("Журнал")!;
  expect(workbook.getWorksheet("Работы и правила")!.getCell("B5").value).toBe("2026-12-10");
  journal.getCell("C3").value = "Был";
  journal.getCell("D3").value = 3;
  workbook.getWorksheet("Баллы")!.getCell("C3").value = 87;
  await workbook.xlsx.writeFile(path);
  await page.locator('input[type="file"]').setInputFiles(path);
  await expect.poll(() => imported).toEqual({ lessons: [{ lessonId: "lesson", version: 3, rows: [{ studentId: "student", grade: 4, attendance: "present", plusCount: 3 }] }], scores: [{ studentId: "student", componentId: "a", points: 87, version: 0 }], planVersion: 1 });
});
test("assigned teacher explicitly enables final correction with mandatory reason", async ({page}, testInfo) => {
  await page.route("**/api/identity/session",r=>r.fulfill({json:{userId:"teacher",universityId:"demo",displayName:"Тестовый преподаватель",roles:["Staff","Teacher"],permissions:[{permission:"grades.read",groupId:"group"},{permission:"grades.write",groupId:"group"}],areas:["staff"]}}));
  await page.route("**/api/identity/staff-context",r=>r.fulfill({json:{roles:["Teacher"],groups:[{id:"group",name:"ИВТ-401",actions:["grades.read","grades.write"]}],assignments:[{id:"assignment",courseId:"course",groupId:"group",semesterId:"term",courseName:"Базы данных"}]}}));
  await page.route("**/api/academic-performance/staff/groups",r=>r.fulfill({json:[{id:"group",name:"ИВТ-401"}]}));
  await page.route("**/api/academic-performance/semesters",r=>r.fulfill({json:{semesters:[{id:"term",label:"Осень 2026"}],defaultSemesterId:"term"}}));
  await page.route("**/api/academic-performance/staff/groups/group/students",r=>r.fulfill({json:[{id:"student",name:"Тестовый Студент"}]}));
  await page.route("**/api/academic-performance/staff/students/student?*",r=>r.fulfill({json:{semesterId:"term",summary:{total:1,passed:1,debts:0,average:4,credits:0,nextExam:null},disciplines:[{id:"course",name:"Базы данных",teacher:"Тестовый преподаватель",assessment:"exam",assessmentDate:null,grades:[],final:{kind:"grade",value:4},status:"passed",debtReason:null,isLocal:true,version:2}]}}));
  await page.route("**/api/academic-performance/staff/students/student/courses/course/history",r=>r.fulfill({json:[]}));
  await page.goto("/staff/academic-performance?view=finals");
  await page.getByLabel("Группа",{exact:true}).selectOption("group");
  await page.getByLabel("Студент",{exact:true}).selectOption("student");
  await page.getByLabel("Дисциплина",{exact:true}).selectOption("course");
  await expect(page.getByLabel("Итоговый результат",{exact:true})).toBeDisabled();
  await page.getByRole("button",{name:"Исправить результат",exact:true}).click();
  await expect(page.getByRole("button",{name:"Сохранить результат",exact:true})).toBeDisabled();
  await page.getByLabel("Причина изменения (обязательно)").fill("Исправлена ошибка переноса результата");
  await expect(page.getByRole("button",{name:"Сохранить результат",exact:true})).toBeEnabled();
  await page.screenshot({path:testInfo.outputPath("final-correction-360.png"),fullPage:true});
});
