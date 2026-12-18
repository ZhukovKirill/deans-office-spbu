import { test, expect } from './test';
import { mockRequests } from './requests-http';
import { requestExamples } from '../src/modules/requests/demo';
test('lost create response retains operation key across reload and retry',async({page})=>{
 await page.route('**/api/identity/session',r=>r.fulfill({json:{userId:'s',universityId:'u',studentId:'s',roles:['Student'],areas:['student'],permissions:[],displayName:'Студент'}}));
 await mockRequests(page);const operations:string[]=[];
 await page.route('**/api/requests/student/11111111-1111-1111-1111-111111111115', r=>r.fulfill({json:{...requestExamples[0],id:'11111111-1111-1111-1111-111111111115',number:'1005'}}));
 await page.route('**/api/requests/student',async route=>{if(route.request().method()!=='POST')return route.fallback();const body=route.request().postDataJSON();operations.push(body.operationId);if(operations.length===1)return route.abort();return route.fulfill({status:200,json:{...requestExamples[0],id:'11111111-1111-1111-1111-111111111115',number:'1005',input:body.input}})});
 for(let i=0;i<2;i++) {if(i===0)await page.goto('/student/requests?view=create');else await page.reload();await page.getByLabel('Вид заявки').selectOption('dormitory'); await page.getByLabel('Причина',{exact:true}).fill('Проверка повтора');await page.getByRole('button',{name:'Проверить'}).click();await page.getByRole('button',{name:'Отправить заявку'}).click();if(i===0)await expect(page.getByRole('alert')).toContainText('Данные сохранены');else await expect(page.getByRole('heading',{name:'Заявка отправлена'})).toBeVisible();}
 expect(operations).toHaveLength(2);expect(operations[1]).toBe(operations[0]);
});
test('resolved operation does not remain behind Back navigation',async({page})=>{
 await page.route('**/api/identity/session',r=>r.fulfill({json:{userId:'s',universityId:'u',studentId:'s',roles:['Student'],areas:['student'],permissions:[],displayName:'Студент'}}));
 await mockRequests(page);const operations:string[]=[];
 await page.route('**/api/requests/student',async route=>{if(route.request().method()!=='POST')return route.fallback();operations.push(route.request().postDataJSON().operationId);return route.fallback()});
 await page.goto('/student/requests');
 for(let i=0;i<2;i++) {await page.getByRole('link',{name:'Создать заявку'}).click();await page.getByLabel('Вид заявки').selectOption('dormitory'); await page.getByLabel('Причина',{exact:true}).fill('Новая заявка '+i);await page.getByRole('button',{name:'Проверить'}).click();await page.getByRole('button',{name:'Отправить заявку'}).click();await expect(page.getByRole('heading',{name:'Заявка отправлена'})).toBeVisible();await page.goBack();await expect(page).toHaveURL(/\/student\/requests$/);}
 expect(operations).toHaveLength(2);expect(operations[1]).not.toBe(operations[0]);
});
