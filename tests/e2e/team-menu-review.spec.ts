import {test,expect} from "@playwright/test";
test("team menus separate instructors from employee HR and expose five approval stages",async({page})=>{
 await page.goto('/?view=people-instructors',{waitUntil:'networkidle'});
 await expect(page.locator('#admin-sidebar')).toContainText('교육팀 업무');await expect(page.locator('#admin-sidebar')).toContainText('행정팀 업무');
 await expect(page.locator('.admin-nav-item.is-active')).toContainText('강사 관리');
 const tabs=page.locator('.admin-tabs');await expect(tabs).toContainText('강사·계약');await expect(tabs).toContainText('출강·대체');await expect(tabs).toContainText('강사비');await expect(tabs).not.toContainText('직원·업무분장');
 await page.goto('/?view=people-staff',{waitUntil:'networkidle'});await expect(page.locator('.admin-tabs')).toContainText('직원·업무분장');await expect(page.locator('.admin-tabs')).not.toContainText('강사·계약');
 await page.goto('/?view=education-students',{waitUntil:'networkidle'});await expect(page.locator('.admin-nav-item.is-active')).toContainText('교육생 관리');await expect(page.locator('.admin-tabs')).toContainText('상담·지원');
 await page.goto('/?view=approvals-compose',{waitUntil:'networkidle'});await expect(page.locator('.admin-tabs button')).toHaveText(['기안','결재','진행','반려','완료']);await page.locator('.admin-tabs').getByRole('button',{name:'반려',exact:true}).click();await expect(page).toHaveURL(/view=approvals-returned/);await expect(page.locator('.admin-tabs [aria-current=page]')).toHaveText('반려');expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
});
