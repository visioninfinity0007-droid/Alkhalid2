import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

test('fresh selection, switching duplicate hints, missing location, verified overlays and independent zero review',async()=>{
 const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true});
 try{
 const page=await b.newPage();
 page.setDefaultTimeout(5000);
 await page.setContent('<main id="demo"></main>');
 await page.addScriptTag({path:'demo.js'});
 const verify=page.locator('#verify'),lat=page.locator('input[name=latitude]');
 assert.ok(await verify.isDisabled());
 assert.equal(await lat.inputValue(),'');
 assert.equal(await page.locator('#map').getAttribute('data-zoom'),'10');
 assert.deepEqual(await page.locator('output').allTextContents(),['0','1','0']);
 assert.equal(await page.locator('[data-fence=true]').count(),0);
 await page.click('#map');
 assert.ok(await verify.isEnabled());
 assert.equal(Number(await lat.inputValue()),26);
 await page.click('#drag');
 assert.equal(Number(await lat.inputValue()),27);
 await page.click('#switch');
 assert.ok(await verify.isDisabled());
 assert.equal(await lat.inputValue(),'');
 await page.click('#trusted');
 assert.deepEqual(await page.locator('output').allTextContents(),['1','2','1']);
 assert.equal(await page.locator('[data-fence=true]').count(),2);
 await page.click('#switch');
 assert.ok(await verify.isDisabled());
 assert.equal(await page.locator('[data-fence=true]').count(),0);
 const manual=page.locator('form input[inputmode=decimal]');
 await manual.first().fill('25');
 assert.ok(await verify.isDisabled());
 await manual.last().fill('66.2');
 assert.ok(await verify.isEnabled());
 await manual.first().fill('25x');
 assert.ok(await verify.isDisabled());
 const rows=page.locator('section');
 await rows.first().locator('input').fill('0');
 assert.match(await rows.first().innerText(),/-90.00/);
 assert.match(await rows.nth(1).innerText(),/Verified by Reviewer/);
 assert.ok(await rows.last().locator('input').isDisabled());
 await rows.first().getByText('Mark verified').click();
 assert.deepEqual(JSON.parse(await page.getAttribute('body','data-saved')??'null'),['1','1','0',true]);
 }finally{await b.close()}
});
