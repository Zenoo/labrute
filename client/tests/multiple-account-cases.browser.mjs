import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import {
  mkdtempSync, realpathSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename, dirname, join,
} from 'node:path';

const data = `
const time = '2026-11-11T12:00:00Z';
const makeCase = (id, signal, count) => ({id: id.repeat(64), signal, accountCount: count,
  threshold: signal === 'browser' ? 3 : 30, status: 'open', revision: 1, ruleVersion: 1,
  appealCode: id.repeat(8)+'-'+id.repeat(4)+'-4'+id.repeat(3)+'-8'+id.repeat(3)+'-'+id.repeat(12),
  confidence: 'uncalibrated', scoreEvidence: {version:2, percentage:65, factors:[
    {key:'shared-browser',points:40,maxPoints:40,matchedAccounts:count,totalAccounts:count},
    {key:'account-switching',points:15,maxPoints:15,matchedAccounts:count,totalAccounts:count},
    {key:'similar-user-names',points:5,maxPoints:5,matchedAccounts:count,totalAccounts:count,
      examples:['account-1: Zenoo01', 'account-2: Zenoo02']},
    {key:'similar-brute-names',points:5,maxPoints:5,matchedAccounts:count,totalAccounts:count,
      examples:['account-1: Warlock01', 'account-2: Warlock02']}]},
  detectedAt: time, firstSeen: time, lastSeen: time,
  windowStart: time, windowEnd: time, browserId: id + '-browser', excludedCount: 0});
const cases = [makeCase('a', 'fingerprint-ip', 31), makeCase('b', 'browser', 4), makeCase('c', 'browser', 5)];
const fixture = window.__fixture = { requests: [], errors: [], reviews: [], User: {
  async createMultipleAccountCase(input) {
    fixture.requests.push(['create', input]);
    cases.push({...makeCase('d', 'manual', input.userIds.length), status:'processed',
      scoreEvidence:null, creationReview:{reason:input.reason, reviewerId:'admin'}});
    return {id: 'd'.repeat(64)};
  },
  async getForAdmin({identifier}) {
    fixture.requests.push(['profile',identifier]);
    const id = identifier.replace(/^USER-/i, '').toLowerCase();
    const legacy = id === '38e05f4c-a7fb-410c-9501-1cae88f8489e';
    const olderBans = Array.from({length:legacy ? 1 : 6}, (_,i) =>
      ({id:'legacy-'+i,date:'2025-01-0'+(i+1)+'T12:00:00Z'}));
    const matchingLog = {id:'matching-log',date:new Date(new Date(time).getTime()+6).toISOString()};
    return {duplicates:[],banHistory:legacy ? olderBans : [matchingLog,...olderBans],
      securityHistory:legacy ? [] : [{id:'audit',action:'ban',actorId:'staff',
      createdAt:new Date(new Date(time).getTime()+11).toISOString(),
      reason:'Current ban explanation'}],user:{id,name:'Profile case account',lang:'en',
      appealReference:'0123456789ABCDEF',admin:false,moderator:false,connexionToken:'test',bruteLimit:3,gold:0,fightSpeed:1,
      backgroundMusic:true,dinorpgDone:null,createdAt:time,lastSeen:time,bannedAt:time,
      banAppealCode:legacy ? null : cases.find(c => c.signal === 'manual')?.appealCode,
      banReason:'multipleAccounts',brutes:[],achievements:[],displayVersusPage:false,
      alwaysDisplayScrubber:false,displayOpponentDetails:false,transferedBrutesCount:0,termsAccepted:true}};
  },
  async multipleAccounts(status, cursor, userId) {
    fixture.requests.push(['list', status, cursor]);
    if(userId === '38e05f4c-a7fb-410c-9501-1cae88f8489e') return {cases:[],nextCursor:null};
    if(userId) return {cases:[
      ...cases.filter(c => c.signal === 'manual'),
      {...cases[0], accountAction:{caseId:cases[0].id,userId,
        policyVersion:1,status:'skipped',reason:'Automatic review skipped',attempts:1,updatedAt:time}},
      {...cases[1], accountAction:{caseId:cases[1].id,userId,
        policyVersion:1,status:'banned',reason:'Repeated past ban',attempts:1,updatedAt:time}}
    ],nextCursor:null};
    const rows = cases.filter(c => status === 'all' || c.status === status);
    return {cases: cursor ? rows.slice(2) : rows.slice(0, 2), nextCursor: !cursor && rows.length > 2 ? 'page2' : null};
  },
  async resolveAppealCode(code) {
    fixture.requests.push(['resolve',code]);
    return {userId:'11111111-1111-4111-8111-111111111111',caseCode:'MC-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'};
  },
  async relatedAccounts(userId, cursor, relations) {
    fixture.requests.push(['related',userId,cursor,relations]);
    const showBrowser = relations.includes('browserId');
    const showIp = relations.includes('ip');
    return {accounts:[{id:cursor ? '44444444-4444-4444-8444-444444444444' : '33333333-3333-4333-8333-333333333333',
      name:cursor ? 'Related active account' : 'Related banned <img src=x>',
      bannedAt:cursor ? null : time,banReason:'multipleAccounts',createdAt:time,lastSeen:time,
      sharedBrowserIds:showBrowser ? ['legacy-browser'] : [],browserCount:Number(showBrowser),
      sharedFingerprints:[],fingerprintCount:0,sharedIps:showIp ? ['192.0.2.1'] : [],ipCount:Number(showIp)}],
      nextCursor:cursor ? null : '33333333-3333-4333-8333-333333333333',
      identifierCounts:{browsers:Number(showBrowser),fingerprints:0,ips:Number(showIp)}};
  },
  async multipleAccountCase(id, offset = 0, account) {
    fixture.requests.push(['detail', id, offset, account]);
    const row = cases.find(c => c.id === id || ('MC-'+c.appealCode).toLowerCase() === id.trim().toLowerCase());
    if (id[0] === 'a') await new Promise(resolve => setTimeout(resolve, 180));
    return {case: {...row}, creationReview:row.creationReview, appealingAccount: account ? {id:account,appealReference:'0123456789ABCDEF',name:'Specific appealing account',
      bannedAt:time,banReason:'multipleAccounts',banAppealCode:row.appealCode,deleted:false} : undefined,
      users: Array.from({length: Math.min(25, row.accountCount - offset)}, (_, i) =>
      ({id: id[0] + '-user-' + (offset+i), name: 'Account' + (offset+i),
        createdAt:time, lastSeen:time, bannedAt: row.signal === 'manual' ? time : null})),
      nextAccountOffset: offset+25 < row.accountCount ? offset+25 : null, exemptions: [],
      reviews: fixture.reviews.filter(r => r.caseId === id)};
  },
  async reviewMultipleAccountCase(id, input) {
    fixture.requests.push(['review', id, input]);
    const row = cases.find(c => c.id === id);
    if (input.revision !== row.revision) throw new Error('stale review');
    row.revision++; row.status = input.decision;
    fixture.reviews.push({id: 'review', caseId: id, reviewerId: 'admin', ...input, createdAt: time});
    return {revision: row.revision};
  }
} };
export default fixture;
`;

const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Routes, Route} from 'react-router';
import {ThemeProvider} from '@mui/material';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import {MultipleAccountsView} from '/src/views/admin/MultipleAccountsView.tsx';
import {UserAdminView} from '/src/views/admin/UserAdminView.tsx';
import {adminLight} from '/src/theme/admin.ts';
import fixture from 'virtual:case-data';
const root = createRoot(document.getElementById('root'));
dayjs.extend(utc);
root.render(React.createElement(ThemeProvider, {theme:adminLight},
  React.createElement(MemoryRouter, {}, React.createElement(MultipleAccountsView))));
const wait = async (fn) => { for(let i=0;i<300;i++){if(fn()) return; await new Promise(r=>setTimeout(r,20));} throw new Error('Timed out: '+fn); };
const button = (label) => [...document.querySelectorAll('button')].find(b => b.textContent.includes(label));
const caseGrid = () => document.querySelector('[role="grid"][aria-label="Multiple-account cases"]');
const casePageButton = (direction) => caseGrid().closest('.MuiDataGrid-root')
  .querySelector('button[aria-label="Go to '+direction+' page"]');
const caseRow = (signal, count) => [...caseGrid()?.querySelectorAll('[role="row"][data-id]') ?? []]
  .find(row => {
    const cells = row.querySelectorAll('[role="gridcell"]');
    return cells[0]?.textContent === signal && (count === undefined || cells[1]?.textContent === String(count));
  });
const assert = (condition, message) => {if(!condition) throw new Error(message);};
const inputValue = (input, value) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', {bubbles:true}));
};
const backToCases = async () => {
  button('Back to cases').click();
  await wait(() => caseRow('browser', 4));
};
(async () => {
  await wait(() => caseRow('fingerprint-ip'));
  assert(document.querySelector('input').autocomplete === 'off', 'appeal field allows browser autocomplete');
  assert(caseRow('fingerprint-ip').textContent.includes('65% suspicion'), 'case table missing score');
  casePageButton('next').click();
  await wait(() => caseRow('browser', 5));
  assert(!caseRow('fingerprint-ip'), 'case pagination kept the previous page');
  casePageButton('previous').click();
  await wait(() => caseRow('fingerprint-ip'));
  caseRow('fingerprint-ip').querySelector('button').click();
  await wait(() => fixture.requests.some(r => r[0] === 'detail' && r[1][0] === 'a'));
  assert(!caseGrid() && !button('Find appeal'), 'case detail still shows list controls');
  await backToCases();
  caseRow('browser', 4).querySelector('button').click();
  await wait(() => document.body.textContent.includes('b-browser'));
  assert(document.body.textContent.includes('Suspicion score: 65%'), 'evidence missing score');
  assert(document.body.textContent.includes('at least 3 rapid browser account changes'), 'switching evidence missing');
  assert(document.body.textContent.includes('account-1: Warlock01'), 'brute name example missing');
  assert(document.body.textContent.includes('account-2: Zenoo02'), 'user name example missing');
  assert(document.body.textContent.includes('Accounts sharing one browser: 4/4'), 'evidence missing score explanation');
  await new Promise(r=>setTimeout(r,230));
  assert(!document.body.textContent.includes('a-browser'), 'stale response replaced current evidence');
  await backToCases();
  caseRow('fingerprint-ip').querySelector('button').click();
  await wait(() => document.body.textContent.includes('a-browser'));
  button('Next accounts').click();
  await wait(() => document.body.textContent.includes('Account25'));
  assert(!document.querySelector('a[href$="a-user-0"]'), 'account pagination kept old users');
  button('Previous accounts').click();
  await wait(() => document.querySelector('a[href$="a-user-0"]'));
  assert(document.body.textContent.includes('Last seen (UTC)'), 'account activity date missing');
  document.querySelector('[role="combobox"]')
    .dispatchEvent(new MouseEvent('mousedown', {bubbles:true, button:0}));
  await wait(() => [...document.querySelectorAll('[role="option"]')].some(x => x.textContent === 'Needs action'));
  [...document.querySelectorAll('[role="option"]')].find(x => x.textContent === 'Needs action').click();
  const input = document.querySelector('textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Review <b>literal</b> evidence');
  input.dispatchEvent(new Event('input', {bubbles:true}));
  await wait(() => !button('Save review').disabled);
  button('Save review').click();
  await wait(() => fixture.reviews.length === 1 && document.body.textContent.includes('Review <b>literal</b> evidence'));
  assert(!document.querySelector('b'), 'review text was interpreted as HTML');
  assert(fixture.requests.filter(r => r[0] === 'review').length === 1, 'duplicate review');
  assert(fixture.reviews[0].caseId[0] === 'a', 'review saved for wrong selection');
  await backToCases();
  const appealCode = 'MC-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  inputValue(document.querySelector('input'), appealCode);
  await wait(() => !button('Find appeal').disabled);
  button('Find appeal').click();
  await wait(() => document.body.textContent.includes('b-browser'));
  assert(document.body.textContent.includes(appealCode), 'appeal did not resolve the requested case');
  assert(document.body.textContent.includes('AP- code or account ID'), 'case-only ambiguity not explained');
  const appealingUser = '11111111-1111-4111-8111-111111111111';
  const specificCode = 'MC-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/USER-' + appealingUser;
  await backToCases();
  inputValue(document.querySelector('input'), specificCode);
  button('Find appeal').click();
  await wait(() => document.body.textContent.includes('Specific appealing account'));
  assert(fixture.requests.some(r => r[0] === 'detail' && r[3] === appealingUser), 'account identity not sent to server');
  assert([...document.querySelectorAll('a')].some(a => a.textContent.includes('review / unban')
    && a.getAttribute('href') === '/admin-panel/user/' + appealingUser), 'appeal points to wrong account');
  button('Next accounts').click();
  await wait(() => document.body.textContent.includes('Account25'));
  assert(document.body.textContent.includes('Specific appealing account'), 'pagination lost appealing account');
  await backToCases();
  inputValue(document.querySelector('input'), 'AP-0123456789ABCDEF');
  button('Find appeal').click();
  await wait(() => fixture.requests.some(r => r[0] === 'resolve' && r[1] === 'AP-0123456789ABCDEF'));
  await wait(() => document.body.textContent.includes('Specific appealing account'));
  assert(document.body.textContent.includes('Appeal code: AP-0123456789ABCDEF'), 'short reference missing');
  await backToCases();
  caseRow('browser',4).querySelector('button').click();
  await wait(() => document.body.textContent.includes('b-browser'));
  assert(!document.body.textContent.includes('Specific appealing account'), 'case selection retained a different appellant');
  await backToCases();
  button('Create case').click();
  await wait(() => document.querySelector('[role="dialog"] textarea'));
  const [accounts, explanation] = [...document.querySelectorAll('[role="dialog"] textarea')]
    .filter(x => x.getAttribute('aria-hidden') !== 'true');
  assert(accounts.autocomplete === 'off' && explanation.autocomplete === 'off',
    'case dialog fields allow browser autocomplete');
  inputValue(accounts, appealingUser + ', 22222222-2222-4222-8222-222222222222');
  inputValue(explanation, 'Verified by staff');
  await wait(() => !button('Create case and ban accounts').disabled);
  button('Create case and ban accounts').click();
  await wait(() => document.body.textContent.includes('Manual ban case'));
  assert(document.body.textContent.includes('Verified by staff'), 'manual case missing ban explanation');
  assert(!caseGrid() && !button('Find appeal'), 'manual case still shows list controls');
  assert(fixture.requests.filter(r => r[0] === 'create').length === 1, 'manual case submitted twice');
  assert(fixture.errors.length === 0, JSON.stringify(fixture.errors));
  root.render(React.createElement(MemoryRouter, {key:'profile', initialEntries:['/admin-panel/user/11111111-1111-4111-8111-111111111111']},
    React.createElement(Routes,{},React.createElement(Route,{path:'/admin-panel/user/:id', element:React.createElement(UserAdminView)}))));
  const history = () => document.querySelector('section[aria-label="Previous sanctions"]');
  const userCases = () => document.querySelector('section[aria-label="Multiple-account cases"]');
  await wait(() => userCases()?.textContent.includes('Automatic action'));
  const historyRect = history().getBoundingClientRect();
  const casesRect = userCases().getBoundingClientRect();
  assert(historyRect.left === casesRect.left && historyRect.width === casesRect.width
    && casesRect.top >= historyRect.bottom,
    'cases and history must be stacked at full width');
  assert(document.body.textContent.includes('65% suspicion'), 'profile missing case score');
  assert(!document.body.textContent.includes('Users sharing fingerprints'), 'legacy fingerprint table still mounted');
  assert(!document.body.textContent.includes('Users sharing browser IDs'), 'legacy browser table still mounted');
  assert([...document.querySelectorAll('a')].some(a => a.getAttribute('href')?.includes('/admin-panel/multiple-accounts?case=')), 'profile missing case deep link');
  const entries = history().querySelectorAll('li');
  assert(entries.length === 5 && entries[0].getBoundingClientRect().height > 0, 'recent history is hidden');
  assert(entries[0].textContent.includes('2025-01-06'), 'duplicate ban was kept or dates are out of order');
  assert(!history().textContent.includes('Current ban explanation'), 'current ban repeated in history');
  assert(document.body.textContent.split('Current ban explanation').length === 2, 'missing or repeated reason');
  const currentCase = document.querySelector('a[href*="case=MC-dddd"]');
  assert(currentCase?.textContent.includes('View ban case'), 'current ban case link is missing');
  assert(!userCases().textContent.includes('Manual case'), 'current ban repeated in case list');
  assert(!userCases().textContent.includes('Repeated past ban'), 'past ban outcome repeated in case list');
  assert(userCases().textContent.includes('Automatic review skipped'), 'skipped action is missing');
  button('Show all 6 sanctions').click();
  await wait(() => history().querySelectorAll('li').length === 6);
  assert(history().textContent.includes('2025-01-01'), 'older sanctions are missing');
  assert(!fixture.requests.some(r => r[0] === 'related'), 'profile automatically scanned historical identifiers');
  root.render(React.createElement(MemoryRouter, {key:'legacy-profile',
    initialEntries:['/admin-panel/user/USER-38e05f4c-a7fb-410c-9501-1cae88f8489e']},
    React.createElement(Routes,{},React.createElement(Route,{path:'/admin-panel/user/:id',element:React.createElement(UserAdminView)}))));
  await wait(() => history()?.querySelector('li')?.textContent.includes('2025-01-01 12:00:00 UTC'));
  assert(document.querySelector('dl').textContent.includes('Ban reasonMultiple accounts'), 'legacy ban reason hidden');
  assert(document.querySelector('dl').textContent.includes('AP-0123456789ABCDEF'), 'short account appeal code missing');
  const legacyEntry = history().querySelector('li');
  assert(legacyEntry.getBoundingClientRect().height > 0, 'legacy ban is hidden');
  assert(legacyEntry.textContent.includes('2025-01-01 12:00:00 UTC'), 'legacy ban date is missing');
  assert(legacyEntry.textContent.includes('Reason and actor unavailable'), 'legacy ban context is missing');
  assert(!fixture.requests.some(r => r[0] === 'related'), 'legacy lookup must be explicit');
  button('Check related accounts').click();
  await wait(() => document.body.textContent.includes('Related banned <img src=x>'));
  assert(!document.querySelector('img[src="x"]'), 'historical evidence interpreted as HTML');
  assert(document.body.textContent.includes('legacy-browser'), 'historical overlap not displayed');
  assert(document.body.textContent.includes('does not prove common ownership'), 'related evidence caveat missing');
  button('Next related accounts').click();
  await wait(() => document.body.textContent.includes('Related active account'));
  assert(!document.body.textContent.includes('Related banned <img src=x>'), 'historical pagination retained old accounts');
  button('Previous related accounts').click();
  await wait(() => document.body.textContent.includes('Related banned <img src=x>'));
  const relationCheckbox = label => [...document.querySelectorAll('fieldset label')]
    .find(element => element.textContent === label).querySelector('input');
  relationCheckbox('Browser IDs').click();
  await wait(() => button('Check related accounts'));
  assert(!document.body.textContent.includes('legacy-browser'), 'changed filters kept stale results');
  const before = fixture.requests.filter(r => r[0] === 'related').length;
  button('Check related accounts').click();
  await wait(() => document.body.textContent.includes('192.0.2.1'));
  const filtered = fixture.requests.filter(r => r[0] === 'related').slice(before);
  assert(filtered.length === 1 && filtered[0][2] === undefined, 'filter change did not restart pagination');
  assert(filtered[0][3].join(',') === 'ip,fingerprint', 'selected relations not sent together');
  assert(!document.body.textContent.includes('legacy-browser'), 'unchecked browser evidence was displayed');
  relationCheckbox('IP addresses').click();
  relationCheckbox('Fingerprints').click();
  await wait(() => button('Check related accounts').disabled);
  document.body.dataset.caseResult = 'passed';
  document.getElementById('result').textContent = JSON.stringify({result:'passed', requests:fixture.requests.length,
    checks:['case pagination','account pagination','stale response discarded','reason escaped','review saved once','appeal code lookup','user profile uses cases and action audit']});
})().catch(error => {document.body.dataset.caseResult='failed';document.getElementById('result').textContent=error.stack;});
`;

const server = await createServer({
  root: process.cwd(),
  configFile: false,
  appType: 'custom',
  optimizeDeps: { include: ['@labrute/prisma'] },
  server: {
    host: '127.0.0.1',
    port: 0,
    hmr: false,
  },
  plugins: [{
    name: 'case-fixture',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === 'virtual:case-data' || source === '/case-entry.jsx') {
        return '\0' + source;
      }

      if (importer && /\/(?:views\/admin\/(?:MultipleAccountsView|UserAdminView)|components\/admin\/(?:UserCasePanel|UserRelatedAccountsPanel|CreateMultipleAccountCaseDialog))\.tsx$/.test(importer.replaceAll('\\', '/'))) {
        if (source.endsWith('/hooks/useAuth')) {
          return '\0case-auth';
        }

        if (source.endsWith('/hooks/useServer')) {
          return '\0case-server';
        }

        if (source.endsWith('/hooks/useAlert')) {
          return '\0case-alert';
        }

        if (source.endsWith('/components/Page')) {
          return '\0case-page';
        }
      }
    },
    load(id) {
      if (id === '\0virtual:case-data') {
        return data;
      }

      if (id === '\0/case-entry.jsx') {
        return entry;
      }

      if (id === '\0case-auth') {
        return 'const user={admin:true}; export const useAuth=()=>({user});';
      }

      if (id === '\0case-server') {
        return 'import data from "virtual:case-data"; export const useServer=()=>data;';
      }

      if (id === '\0case-alert') {
        return 'import data from "virtual:case-data"; const alert={open:(...args)=>{if(args[0]==="error")data.errors.push(args);}}; export const useAlert=()=>alert;';
      }

      if (id === '\0case-page') {
        return 'import React from "react"; export const Page=({children})=>React.createElement("main",{},children);';
      }
    },
  }],
});

server.middlewares.use('/case-fixture', async (_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(await server.transformIndexHtml('/case-fixture', '<!doctype html><html><body><div id="root"></div><pre id="result"></pre><script type="module" src="/case-entry.jsx"></script></body></html>'));
});
await server.listen();
const browserDir = mkdtempSync(join(tmpdir(), 'labrute-case-browser-'));

console.log('BROWSER_DIR=' + browserDir);

try {
  const browser = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking',
    '--window-size=1440,1000',
    '--user-data-dir=' + browserDir, '--dump-dom', '--virtual-time-budget=10000',
    'http://127.0.0.1:' + server.httpServer.address().port + '/case-fixture',
  ], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let html = '';
  let stderr = '';

  browser.stdout.on('data', chunk => {
    html += chunk;
  });
  browser.stderr.on('data', chunk => {
    stderr += chunk;
  });
  const timeout = setTimeout(() => browser.kill(), 45000);

  await new Promise((resolve, reject) => {
    browser.on('exit', resolve);
    browser.on('error', reject);
  });
  clearTimeout(timeout);
  const result = html.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1];

  console.log('BROWSER_RESULT=' + (result || 'missing result'));

  if (!html.includes('data-case-result="passed"')) {
    console.log(stderr.slice(-1500));
    process.exitCode = 1;
  }
} finally {
  await server.close();
  const target = realpathSync(browserDir);

  if (dirname(target) !== realpathSync(tmpdir()) || !basename(target).startsWith('labrute-case-browser-')) {
    // Refuse deletion without replacing a failure already propagating from the browser test.
    console.error('Unexpected browser cleanup directory:', target);
    process.exitCode = 1;
  } else {
    rmSync(target, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
}
