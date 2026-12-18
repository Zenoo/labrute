import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename, dirname, join, resolve,
} from 'node:path';
import { createServer } from 'vite';

const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Routes, Route, Link} from 'react-router';
import {useTheme} from '@mui/material';
import {createInstance} from 'i18next';
import {I18nextProvider} from 'react-i18next';
import {LocalizationProvider} from '@mui/x-date-pickers';
import {AdapterDayjs} from '@mui/x-date-pickers/AdapterDayjs';
import {Version} from '@labrute/core';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import {AdminDashboard} from '/src/layouts/AdminDashboard.tsx';
import {AdminView} from '/src/views/admin/AdminView.tsx';
import {AdminDirectoryView} from '/src/views/admin/AdminDirectoryView.tsx';
import {ReportAdminView} from '/src/views/admin/ReportAdminView.tsx';
import {BruteAdminView} from '/src/views/admin/BruteAdminView.tsx';
import {ClanAdminView} from '/src/views/admin/ClanAdminView.tsx';
import {UserAdminView} from '/src/views/admin/UserAdminView.tsx';
import {BannedUsersView} from '/src/views/BannedUsersView.tsx';
import {KnownFingerprintsView} from '/src/views/KnownFingerprintsView.tsx';
import {BannedWordsAdminView} from '/src/views/admin/BannedWordsAdminView.tsx';
import {UserLogView} from '/src/views/admin/UserLogView.tsx';
import {AlertProvider} from '/src/hooks/useAlert.tsx';
import {AuthProvider} from '/src/hooks/useAuth.tsx';
import {ServerProvider, useServer as useSessionServer} from '/src/hooks/useServer.tsx';
import {Main} from '/src/layouts/Main.tsx';
import {ThemeSettingsView} from '/src/views/ThemeSettingsView.tsx';
import common from '/src/i18n/locales/en/common.json';
import gameTheme from '/src/i18n/locales/en/gameTheme.json';
import {GameThemeProvider} from '/src/theme/GameThemeProvider.tsx';
import {gameColorEntries} from '/src/theme/gameColors.ts';
import {getGameColor, getGamePalette} from '/src/theme/game.ts';
import {LS_KEY_THEME, LS_KEY_ADMIN_THEME, LS_KEY_GAME_THEME_COLORS} from '/src/utils/constants.ts';
import fixture from 'virtual:dashboard-data';
dayjs.extend(utc);
const h=React.createElement;
const accountId='22222222-2222-4222-8222-222222222222';
const deniedMessage='You do not have permission to access this dashboard.';
const hasSession=async()=>await (await fetch('/fixture-session')).json();
fixture.version=Version;
const themeReload=location.search==='?theme-reload';
const sessionProbe=location.search==='?session-probe';
if(!themeReload){
  localStorage.setItem(LS_KEY_THEME,'light');
  localStorage.setItem(LS_KEY_ADMIN_THEME,'light');
}
function Game() {
  const theme=useTheme();
  return h('div',{hidden:themeReload},h('span',{'data-testid':'game-mode'},theme.palette.mode),
    h('span',{'data-testid':'game-panel'},theme.palette.background.paper),
    h('span',{'data-testid':'game-hp-bar'},theme.palette.hpBar.main),
    h(Link,{to:'/admin-panel/report'},'Return to admin'));
}
function App() {
  return h(LocalizationProvider,{dateAdapter:AdapterDayjs},
        h(MemoryRouter,{initialEntries:[themeReload?'/settings/theme':'/admin-panel/user/'+accountId]},h(GameThemeProvider,{},h(AlertProvider,{},h(AuthProvider,{},h(Routes,{},
          h(Route,{path:'/',element:h(Main)},h(Route,{index:true,element:h(Game)}),
            h(Route,{path:'settings/theme',element:h(React.Fragment,{},h(ThemeSettingsView),h(Game))})),
          h(Route,{path:'/admin-panel',element:h(AdminDashboard)},
            h(Route,{index:true,element:h(AdminView)}),
            h(Route,{path:'report',element:h(ReportAdminView)}),
            h(Route,{path:'banned-users',element:h(BannedUsersView)}),
            h(Route,{path:'known-fingerprints',element:h(KnownFingerprintsView)}),
            h(Route,{path:'banned-words',element:h(BannedWordsAdminView)}),
            h(Route,{path:'user/logs/:userId?',element:h(UserLogView)}),
            h(Route,{path:'user',element:h(AdminDirectoryView,{directory:'user'})}),
            h(Route,{path:'user/:id',element:h(UserAdminView)}),
            h(Route,{path:'clan',element:h(AdminDirectoryView,{directory:'clan'})}),
            h(Route,{path:'clan/:clanId',element:h(ClanAdminView)}),
            h(Route,{path:'brute',element:h(AdminDirectoryView,{directory:'brute'})}),
            h(Route,{path:'brute/:bruteName',element:h(BruteAdminView)}))))))));
}
const rootElement=document.getElementById('root');
const root=createRoot(rootElement);
function SessionProbe() {
  const {loading, User}=useSessionServer();
  React.useEffect(()=>{
    (async()=>{
      if(!loading || !await hasSession()) throw Error('Expected a session during fingerprint loading');
      await User.disconnect();
      if(await hasSession()) throw Error('Session remained active during fingerprint loading');
      document.getElementById('result').textContent='passed';
    })().catch(error=>document.getElementById('result').textContent=error.stack);
  },[User,loading]);
  return null;
}
if(sessionProbe){
  root.render(h(ServerProvider,{},h(SessionProbe)));
}else if(themeReload){
  const i18n=createInstance();
  await i18n.init({lng:'en',fallbackNS:'translation',resources:{en:{translation:common,gameTheme}}});
  root.render(h(I18nextProvider,{i18n},h(App)));
}else{
  root.render(h(App));
}
const wait=async fn=>{for(let i=0;i<400;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Timeout '+fn);};
const check=(value,message)=>{if(!value)throw Error(message);};
const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent===label);
const nav=label=>[...document.querySelectorAll('nav a')].find(a=>a.textContent===label&&a.getClientRects().length);
const goNav=async label=>{if(innerWidth<900){document.querySelector('button[aria-label="Open navigation"]').click();await wait(()=>document.querySelector('[role="presentation"] nav'));}nav(label).click();await new Promise(r=>setTimeout(r,300));};
const menuPaper=()=>nav('Reports')?.closest('.MuiDrawer-paper');
const openMenu=async()=>{
 if(innerWidth<900){
   document.querySelector('button[aria-label="Open navigation"]').click();
 }
 await wait(()=>menuPaper()?.getBoundingClientRect().left===0);
 return menuPaper();
};
const closeMobileMenu=async()=>{
 if(innerWidth<900){
   document.querySelector('.MuiDrawer-root .MuiBackdrop-root').click();
   await wait(()=>!menuPaper());
 }
};
const checkColorScheme=(menu,mode)=>{
 check(getComputedStyle(document.documentElement).colorScheme===mode,'Page scrollbar scheme should be '+mode);
 check(getComputedStyle(menu).colorScheme===mode,'Navigation scrollbar scheme should be '+mode);
};
const grid=label=>document.querySelector('[role="grid"][aria-label="'+label+'"]');
const rows=label=>[...grid(label)?.querySelectorAll('[role="row"][data-id]')??[]];
const pageButton=(label,direction)=>grid(label)?.closest('.MuiDataGrid-root').querySelector('button[aria-label="Go to '+direction+' page"]');
const header=(label,field)=>grid(label).querySelector('[role="columnheader"][data-field="'+field+'"]');
const reportLinks=()=>rows('Reports').flatMap(row=>[...row.querySelectorAll('a')]).filter(a=>a.textContent.startsWith('Reported-'));
const input=label=>[...document.querySelectorAll('input')].find(i=>i.labels?.[0]?.textContent===label);
const setInput=(node,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));};
const filterColumn=async (label,field)=>{
 header(label,field).querySelector('.MuiDataGrid-menuIcon button').click();
 const filterItem=()=>[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent==='Filter');
 await wait(filterItem);
 filterItem().click();
 const fieldInput=()=>document.querySelector('.MuiDataGrid-filterFormValueInput input');
 await wait(fieldInput);
 return fieldInput();
};
const closeFilter=()=>document.querySelector('main h1').click();
const operatorOptions=async ()=>{
 const select=document.querySelector('.MuiDataGrid-filterFormOperatorInput select, .MuiDataGrid-filterFormOperatorInput [role="combobox"]');
 if(select instanceof HTMLSelectElement) return [...select.options];
 select.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
 const options=()=>[...document.querySelectorAll('[role="option"]')];
 await wait(()=>options().length);
 return options();
};
const selectOperator=async label=>{
 const option=(await operatorOptions()).find(item=>item.textContent.toLowerCase()===label);
 check(option,'Missing grid operator: '+label);
 if(option instanceof HTMLOptionElement){
   option.parentElement.value=option.value;
   option.parentElement.dispatchEvent(new Event('change',{bubbles:true}));
 }else{
   option.click();
 }
};
(async()=>{
 if(sessionProbe)return;
 if(themeReload){
   await wait(()=>fixture.finishAuthentication);
   fixture.finishAuthentication();
   await wait(()=>document.querySelector('main h1')?.textContent==='Customize theme');
   await wait(()=>document.querySelector('[data-testid="game-mode"]')?.textContent==='dark');
   check(document.querySelector('[data-testid="game-panel"]').textContent==='#234567',
     'Reload did not apply the saved palette');
   document.getElementById('result').textContent='passed';
   return;
 }
 let deniedDuringSignin=false;
 const observer=new MutationObserver(records=>{
   deniedDuringSignin ||= records.some(record=>[...record.addedNodes]
     .some(node=>node.textContent.includes(deniedMessage)));
 });
 observer.observe(rootElement,{childList:true,subtree:true});
 await wait(()=>fixture.finishAuthentication);
 check(document.querySelector('[aria-label="Loading account"]'),'Dashboard did not wait for sign-in');
 check(fixture.opened.length===0,'Account loaded before sign-in');
 fixture.finishAuthentication();
 await wait(()=>document.querySelector('main').textContent.includes('Account moderation'));
 observer.disconnect();
 check(!deniedDuringSignin,'Dashboard denied access before sign-in finished');
 check(fixture.opened.at(-1)?.[1]===accountId,'Signed-in dashboard did not load the linked account');
 await goNav('Overview');
 await wait(()=>button('Delete daily tournaments'));
 button('Delete daily tournaments').click();
 await wait(()=>document.querySelector('[role="dialog"]'));
 check(fixture.maintenance===0,'Maintenance ran before confirmation');
 button('cancel').click();
 await wait(()=>!document.querySelector('[role="dialog"]'));
 check(fixture.maintenance===0,'Cancel ran maintenance');
 await goNav('Reports');
 await wait(()=>reportLinks().length===20);
 check(!document.querySelector('img[src*="header"]'),'Player header in dashboard');
 const menu=await openMenu();
 checkColorScheme(menu,'light');
 document.querySelector('button[aria-label="accept"]').click();
 await wait(()=>reportLinks().length===19);
 const alert=()=>document.querySelector('.MuiSnackbar-root [role="alert"]');
 await wait(()=>{
   if(!alert()) return false;
   const rect=alert().getBoundingClientRect();
   const x=Math.min(menu.getBoundingClientRect().right,rect.right)-8;
   const y=(rect.top+rect.bottom)/2;
   return x>rect.left && alert().contains(document.elementFromPoint(x,y));
 });
 await closeMobileMenu();
 pageButton('Reports','next').click();pageButton('Reports','next').click();
 await wait(()=>button('Retry'));
 check(reportLinks().length===19,'Failure discarded rows');
 button('Retry').click();
 await wait(()=>reportLinks()[0]?.textContent==='Reported-20');
 check(reportLinks().length===20,'Report pages were appended');
 check(fixture.requests.filter(x=>x.cursor==='20').length===2,'Duplicate load or retry changed cursor');
 pageButton('Reports','previous').click();
 await wait(()=>reportLinks()[0]?.textContent==='Reported-1');
 check(!reportLinks().some(a=>a.textContent==='Reported-0'),'Moderated report returned on previous page');
 const before=getComputedStyle(document.querySelector('main').parentElement).backgroundColor;
 document.querySelector('button[aria-label="Toggle color mode"]').click();
 await wait(()=>getComputedStyle(document.querySelector('main').parentElement).backgroundColor!==before
   && localStorage.getItem(LS_KEY_ADMIN_THEME)==='dark');
 checkColorScheme(await openMenu(),'dark');
 await closeMobileMenu();
 const adminBackground=getComputedStyle(document.querySelector('main').parentElement).backgroundColor;
 check(localStorage.getItem(LS_KEY_ADMIN_THEME)==='dark','Admin mode was not saved');
 check(localStorage.getItem(LS_KEY_THEME)==='light','Admin toggle changed the game preference');
 document.querySelector('a[href="/"]').click();
 await wait(()=>document.querySelector('[data-testid="game-mode"]')?.textContent==='light');
 check(getComputedStyle(document.documentElement).colorScheme==='normal','Dashboard color scheme leaked into the game');
 check(!getComputedStyle(document.documentElement).getPropertyValue('--labrute-snackbar-z-index'),'Dashboard notification layer leaked into the game');
 const gamePanel=()=>document.querySelector('[data-testid="game-panel"]').textContent;
 check(!document.querySelector('a[href="/settings/theme"]'),'Theme link should only appear in the drawer');
 document.querySelector('[data-testid="PersonIcon"]').closest('button').click();
 const drawerTheme=()=>document.querySelector('.MuiDrawer-paper a[href="/settings/theme"]');
 await wait(drawerTheme);
 drawerTheme().click();
 await wait(()=>document.querySelector('h1')?.textContent==='edit'&&!drawerTheme());
 check(!document.querySelector('[role="dialog"]'),'Theme settings opened in a dialog');
 check(document.querySelector('main img[src="/images/en/header/head.webp"]'),'Theme settings are missing the game header');
 check(document.querySelector('main img[src="/images/motiontwin.gif"]'),'Theme settings are missing the game footer');
 check(document.querySelector('main h1').closest('.MuiPaper-mybrute'),'Theme title is missing the game panel style');
 for(const mode of ['light','dark']){
   for(const key of Object.keys(gameColorEntries)){
     check(/^#[0-9a-f]{6}$/.test(getGameColor(getGamePalette(mode,{}),key)), 'Invalid default: '+mode+' '+key);
     check(getGameColor(getGamePalette(mode,{[key]:'#13579b'}),key)==='#13579b', 'Color cannot be customized: '+mode+' '+key);
   }
 }
 const selectMode=async mode=>{
   button(mode==='dark'?'darkMode':'lightMode').click();
   await wait(()=>document.querySelector('[data-testid="game-mode"]').textContent===mode);
   check(localStorage.getItem(LS_KEY_THEME)===mode,'Quick switch did not persist the mode');
 };
 const panelColor=()=>getComputedStyle(document.querySelector('main h1').closest('.MuiPaper-mybrute')).backgroundColor;
 const panelPicker=()=>input('color.panel');
 const selectColor=async name=>{
   button('color.'+name).click();
   await wait(()=>input('color.'+name));
 };
 const originalPanel=gamePanel();
 await selectColor('panel');
 const field=panelPicker();
 const fieldStyle=getComputedStyle(field);
 const measure=document.createElement('canvas').getContext('2d');
 measure.font=fieldStyle.fontSize+' '+fieldStyle.fontFamily;
 const textWidth=field.clientWidth-parseFloat(fieldStyle.paddingLeft)-parseFloat(fieldStyle.paddingRight);
 check(textWidth>=measure.measureText('#123abc').width+2,'Hex input clips a full color value');
 const slider=document.querySelector('.react-colorful__saturation [role="slider"]');
 slider.scrollIntoView({block:'center'});
 const bounds=slider.getBoundingClientRect();
 const mouse=(type,x,y,buttons)=>new MouseEvent(type,{
   bubbles:true,buttons,clientX:bounds.left+bounds.width*x,clientY:bounds.top+bounds.height*y,
 });
 const start=panelColor();
 slider.dispatchEvent(mouse('mousedown',0.2,0.2,1));
 await wait(()=>panelColor()!==start);
 check(getComputedStyle(slider).outlineStyle==='none','Focus outline crosses the picker gradient');
 const firstDragColor=panelColor();
 for(let step=0;step<12;step++){
   window.dispatchEvent(mouse('mousemove',0.25+step*0.05,0.3+step*0.03,1));
   await new Promise(requestAnimationFrame);
 }
 await wait(()=>panelColor()!==firstDragColor);
 check(panelPicker().value===originalPanel,'Dragging committed the draft before release');
 check(!localStorage.getItem(LS_KEY_GAME_THEME_COLORS),'Dragging wrote to storage');
 window.dispatchEvent(mouse('mouseup',0.8,0.63,0));
 await wait(()=>panelPicker().value!==originalPanel&&gamePanel()===panelPicker().value);
 setInput(panelPicker(),'#345678');
 await wait(()=>panelColor()==='rgb(52, 86, 120)');
 button('discard').click();
 await wait(()=>panelPicker().value===originalPanel);
 await wait(()=>panelColor()===start);
 check(!localStorage.getItem(LS_KEY_GAME_THEME_COLORS),'Discard persisted draft colors');
 setInput(panelPicker(),'#345678');
 await selectMode('dark');
 await wait(()=>panelColor()==='rgb(15, 25, 36)');
 check(document.querySelector('main img[src="/images/dark/en/header/head.webp"]'),
   'Dark mode used the light game artwork');
 setInput(panelPicker(),'#234567');
 await selectColor('page');
 setInput(input('color.page'),'#456789');
 await wait(()=>getComputedStyle(rootElement).backgroundImage.includes('rgb(69, 103, 137)'));
 const chooseCategory=async name=>{
   const category=document.querySelector('[role="combobox"][aria-label="category"]');
   category.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
   const item=()=>[...document.querySelectorAll('[role="option"]')]
     .find(option=>option.textContent==='group.'+name);
   await wait(item);
   item().click();
   await wait(()=>!item());
 };
 await chooseCategory('combat');
 const hpPicker=()=>document.getElementById('theme-hex-color');
 await wait(()=>hpPicker()?.value==='#ffff00');
 setInput(hpPicker(),'#aa5577');
 await wait(()=>document.querySelector('[data-testid="game-hp-bar"]').textContent==='#aa5577');
 button('save').click();
 await wait(()=>gamePanel()==='#234567'&&document.querySelector('[role="status"]')?.textContent==='saved');
 const storedPalettes=JSON.parse(localStorage.getItem(LS_KEY_GAME_THEME_COLORS));
 check(storedPalettes.light.panel==='#345678'&&storedPalettes.dark.panel==='#234567',
   'Each base should save its own palette');
 check(storedPalettes.dark['hpBar.main']==='#aa5577','Combat colors were not saved');
 check(localStorage.getItem(LS_KEY_THEME)==='dark','Save did not select the edited base');
 await chooseCategory('appearance');
 await selectColor('panel');
 setInput(panelPicker(),'#abcdef');
 await wait(()=>gamePanel()==='#abcdef');
 await selectMode('light');
 await wait(()=>gamePanel()==='#345678');
 button('reset').click();
 await wait(()=>panelPicker().value==='#fbf2af');
 await wait(()=>gamePanel()===originalPanel&&document.querySelector('[role="status"]')?.textContent==='saved');
 const resetPalettes=JSON.parse(localStorage.getItem(LS_KEY_GAME_THEME_COLORS));
 check(Object.keys(resetPalettes.light).length===0,'Reset did not save the selected base');
 check(resetPalettes.dark.panel==='#234567','Reset persisted an edit to the other base');
 await selectMode('dark');
 check(localStorage.getItem(LS_KEY_ADMIN_THEME)==='dark','Game toggle changed the admin preference');
 await wait(()=>gamePanel()==='#abcdef');
 button('discard').click();
 await wait(()=>gamePanel()==='#234567');
 await selectColor('frame');
 setInput(input('color.frame'),'#775533');
 await wait(()=>getComputedStyle(document.querySelector('main h1').closest('.MuiPaper-mybrute'))
   .boxShadow.includes('rgb(119, 85, 51)'));
 await selectColor('panel');
 setInput(panelPicker(),'#abcdef');
 await wait(()=>gamePanel()==='#abcdef');
 let copiedTheme;
 let clipboardBlocked=false;
 Object.defineProperty(navigator,'clipboard',{value:{async writeText(text){
   if(clipboardBlocked) throw Error('Clipboard permission denied');
   copiedTheme=text;
 }}});
 button('copySettings').click();
 await wait(()=>copiedTheme);
 const exported=JSON.parse(copiedTheme);
 check(exported.mode==='dark'&&exported.palettes.dark.panel==='#abcdef'&&Object.keys(exported.palettes.light).length===0,
   'Copy should include the current draft and both palettes');
 clipboardBlocked=true;
 button('copySettings').click();
 await wait(()=>document.querySelector('textarea[readonly]')?.value===copiedTheme);
 button('importSettings').click();
 const importInput=()=>document.querySelector('textarea:not([readonly])');
 await wait(importInput);
 const pasteTheme=text=>{
   const field=importInput();
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,text);
   field.dispatchEvent(new Event('input',{bubbles:true}));
 };
 pasteTheme(JSON.stringify({...exported,palettes:{...exported.palettes,dark:{panel:'invalid'}}}));
 await wait(()=>!button('importAndSave').disabled);
 button('importAndSave').click();
 await wait(()=>[...document.querySelectorAll('[role="alert"]')].some(element=>element.textContent==='importError'));
 check(gamePanel()==='#abcdef'&&JSON.parse(localStorage.getItem(LS_KEY_GAME_THEME_COLORS)).dark.panel==='#234567',
   'Invalid imports changed the draft or saved colors');
 const imported={...exported,mode:'light',palettes:{light:{panel:'#557799'},dark:resetPalettes.dark}};
 pasteTheme(JSON.stringify(imported));
 await wait(()=>importInput()?.value===JSON.stringify(imported));
 const writeStorage=Storage.prototype.setItem;
 Storage.prototype.setItem=function(key,value){
   if(key===LS_KEY_GAME_THEME_COLORS) throw new DOMException('Storage full','QuotaExceededError');
   return writeStorage.call(this,key,value);
 };
 try{
   button('importAndSave').click();
   await wait(()=>[...document.querySelectorAll('[role="alert"]')].some(element=>element.textContent==='saveError'));
   check(localStorage.getItem(LS_KEY_THEME)==='dark'&&gamePanel()==='#abcdef',
     'A failed import changed the saved mode or the current draft');
 }finally{
   Storage.prototype.setItem=writeStorage;
 }
 button('importAndSave').click();
 await wait(()=>gamePanel()==='#557799'&&document.querySelector('[role="status"]')?.textContent==='imported');
 check(localStorage.getItem(LS_KEY_THEME)==='light'&&JSON.parse(localStorage.getItem(LS_KEY_GAME_THEME_COLORS)).light.panel==='#557799',
   'Import did not persist the mode and palette');
 await selectMode('dark');
 setInput(panelPicker(),'#abcdef');
 await wait(()=>gamePanel()==='#abcdef');
 document.querySelector('main img[src="/images/dark/en/header/head.webp"]').closest('a').click();
 await wait(()=>!panelPicker()&&gamePanel()==='#234567');
 document.querySelector('a[href="/admin-panel/report"]').click();
 await wait(()=>reportLinks().length===19);
 check(getComputedStyle(document.querySelector('main').parentElement).backgroundColor===adminBackground,
   'Game customization changed the admin palette');
 check(document.querySelector('button[aria-label="Toggle color mode"] svg[data-testid="LightModeIcon"]'),'Admin did not retain dark mode');

 // A delayed accepted response must not contaminate the rejected filter.
 document.querySelector('input[value="accepted"]').click();
 document.querySelector('input[value="rejected"]').click();
 await wait(()=>document.querySelector('main').textContent.includes('No rejected reports'));
 await new Promise(r=>setTimeout(r,250));
 check(reportLinks().length===0,'Late filter response contaminated results');
 await goNav('Banned users');
 await wait(()=>button('Retry'));
 check(document.querySelector('main').textContent.includes('Results unavailable'),'Failed request looked like an empty ban list');
 button('Retry').click();
 await wait(()=>rows('Banned users').length===20);
 pageButton('Banned users','next').click();
 await wait(()=>rows('Banned users').length===1);
 document.querySelector('button[aria-label="Unban Player 20"]').click();
 await wait(()=>document.querySelector('[role="dialog"]'));
 button('continue').click();
 await wait(()=>rows('Banned users').length===20);
 const banFilter=await filterColumn('Banned users','name');
 setInput(banFilter,'PLAYER 01');
 await wait(()=>rows('Banned users').length===1);
 check(rows('Banned users')[0].textContent.includes('Player 01'),'Banned-user filter missed a matching row');
 setInput(banFilter,'missing');
 await wait(()=>grid('Banned users').textContent.includes('No matching banned users'));
 closeFilter();
 check(document.documentElement.scrollWidth<=innerWidth,'Banned users table overflows viewport');
 await goNav('Banned words');
 await wait(()=>rows('Banned words').length===20);
 check(fixture.listRequests.filter(([kind])=>kind==='words').length===1,'Banned words prefetched later pages');
 pageButton('Banned words','next').click();
 await wait(()=>rows('Banned words')[0]?.textContent.includes('Word 20'));
 header('Banned words','word').click();
 await wait(()=>fixture.listRequests.at(-1)?.[2]?.sort?.direction==='asc');
 header('Banned words','word').click();
 await wait(()=>rows('Banned words')[0]?.textContent.includes('Word 20'));
 check(fixture.listRequests.at(-1)[1]===0,'Word sorting did not reset pagination');
 const wordFilter=await filterColumn('Banned words','word');
 setInput(wordFilter,'Word 01');
 await wait(()=>rows('Banned words')[0]?.textContent.includes('Word 01'));
 check(fixture.listRequests.at(-1)[2].filter.value==='Word 01','Word filter did not reach the server');
 await selectOperator('is empty');
 await wait(()=>fixture.listRequests.at(-1)?.[2]?.filter?.operator==='isEmpty');
 check(!('value' in fixture.listRequests.at(-1)[2].filter),'Blank operator sent a value');
 await selectOperator('is any of');
 const multiInput=()=>document.querySelector('.MuiDataGrid-filterFormValueInput input[role="combobox"]');
 for(const word of ['Word 01','Word 20']){
   await wait(multiInput);
   setInput(multiInput(),word);
   multiInput().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
 }
 await wait(()=>fixture.listRequests.at(-1)?.[2]?.filter?.value?.length===2);
 check(JSON.stringify(fixture.listRequests.at(-1)[2].filter.value)===JSON.stringify(['Word 01','Word 20']),'Membership values were lost');
 await wait(()=>rows('Banned words').length===2);
 closeFilter();
 await goNav('Known fingerprints');
 await wait(()=>rows('Known fingerprints').length===2);
 header('Known fingerprints','description').click();
 await wait(()=>rows('Known fingerprints')[0]?.textContent.includes('Android'));
 const fingerprintFilter=await filterColumn('Known fingerprints','description');
 check(fingerprintFilter.autocomplete==='off','Grid text filter allows browser autocomplete');
 setInput(fingerprintFilter,'iOS');
 await wait(()=>rows('Known fingerprints').length===1 && rows('Known fingerprints')[0].textContent.includes('iOS'));
 check(fixture.fingerprintRequests===1,'A client-side column filter requested another page');
 closeFilter();
 await goNav('User logs');
 const userIds=input('User IDs');
 check(userIds.autocomplete==='off','Log user ID field allows browser autocomplete');
 setInput(userIds,'11111111-1111-4111-8111-111111111111');
 userIds.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
 await wait(()=>rows('User logs').length===20);
 const eventCell=rows('User logs')[0].querySelector('[data-field="type"]');
 const logLinks=eventCell.querySelectorAll('a');
 check(eventCell.textContent==='Log 0 created the brute Zoila.','Log links lost surrounding spaces');
 check(logLinks.length===2 && logLinks[0].parentElement===logLinks[1].parentElement,
  'Log links are not in the same inline flow');
 const spaceAfterUser=document.createRange();
 spaceAfterUser.setStart(logLinks[0].nextSibling,0);
 spaceAfterUser.setEnd(logLinks[0].nextSibling,1);
 check(spaceAfterUser.getBoundingClientRect().width>0,'Log space after the user link is collapsed');
 pageButton('User logs','next').click();
 await wait(()=>rows('User logs')[0]?.textContent.includes('Log 20'));
 await wait(()=>pageButton('User logs','next').disabled);
 check(rows('User logs').length===1,'User logs appended pages');
 const dateFilter=await filterColumn('User logs','date');
 check(dateFilter.autocomplete==='off','Grid date filter allows browser autocomplete');
 setInput(dateFilter,'2026-11-02');
 await wait(()=>rows('User logs')[0]?.textContent.includes('was banned'));
 check(fixture.logRequests.at(-1).page===1,'Date filter did not reset log pagination');
 closeFilter();
 await goNav('Users');
 await wait(()=>rows('Users')[0]?.querySelector('a'));
 const quickSearch=input('Search users by name or ID');
 check(quickSearch.autocomplete==='off','User search allows browser autocomplete');
 setInput(quickSearch,'directory');
 await wait(()=>fixture.listRequests.at(-1)?.[3]==='directory');
 await wait(()=>rows('Users')[0]?.textContent.includes('Directory user'));
 setInput(quickSearch,'USER-22222222-2222-4222-8222-222222222222');
 await wait(()=>fixture.listRequests.at(-1)?.[3]===quickSearch.value);
 await wait(()=>rows('Users')[0]?.textContent.includes('25/10/2026'));
 const userFilter=await filterColumn('Users','id');
 const appeal='USER-22222222-2222-4222-8222-222222222222';
 setInput(userFilter,appeal);
 await wait(()=>fixture.listRequests.some(([kind,page,query])=>kind==='users'&&page===0&&query.filter?.value===appeal));
 closeFilter();
 await wait(()=>rows('Users')[0]?.querySelector('a'));
 rows('Users')[0].querySelector('a').click();
 await wait(()=>document.querySelector('main').textContent.includes('Account moderation'));
 check(fixture.opened.at(-1)[1]===appeal.slice(5),'User detail did not open by ID');
 check(document.querySelector('main').textContent.includes('Last seen 2026-11-01 UTC'),'User activity date missing');
 await goNav('Clans');
 await wait(()=>rows('Clans')[0]);
 rows('Clans')[0].click();
 await wait(()=>button('Delete clan'));
 check(fixture.opened.at(-1)[0]==='clan','Clan row did not open the editor');
 await goNav('Brutes');
 await wait(()=>rows('Brutes')[0]?.querySelector('a'));
 rows('Brutes')[0].querySelector('a').click();
 await wait(()=>input('Target level'));
 setInput(input('Target level'),'6');
 await wait(()=>!button('Grant XP').disabled);
 button('Grant XP').click();
 await wait(()=>fixture.grants.length===1);
 await wait(()=>input('XP').value==='26');
 check(fixture.grants[0].id==='11111111-1111-4111-8111-111111111111'&&fixture.grants[0].target===6,'Wrong XP request');
 setInput(input('Target level'),'3.5');
 await wait(()=>button('Grant XP').disabled);
 check(document.documentElement.scrollWidth<=innerWidth,'Dashboard overflows viewport');
 fixture.finishAuthentication=null;
 root.render(h(App,{key:'failed-sign-in'}));
 await wait(()=>fixture.finishAuthentication);
 check(!rootElement.textContent.includes(deniedMessage),'Dashboard denied access while sign-in was pending');
 check(await hasSession(),'Dashboard cleared the session cookie while sign-in was pending');
 check(!document.cookie.includes('__Host-labrute-session'),'Session cookie was readable in JavaScript');
 fixture.finishAuthentication(new Error('Temporary request failure'));
 await wait(()=>rootElement.textContent.includes(deniedMessage));
 check(!(await hasSession()),'Failed sign-in retained the session cookie');
 document.getElementById('result').textContent='passed';
})().catch(e=>document.getElementById('result').textContent=e.stack);
`;

const data = `
import {Server} from '/src/utils/Server.ts';
const brute={id:'11111111-1111-4111-8111-111111111111',name:'Test',level:3,xp:2,gender:'male',ranking:0,body:'',colors:'',
 destinyPath:[],skills:[],weapons:[],pets:[],ascendedSkills:[],ascendedWeapons:[],ascendedPets:[],
 hpStat:10,hpValue:10,hpModifier:1,strengthStat:1,strengthValue:1,strengthModifier:1,
 agilityStat:1,agilityValue:1,agilityModifier:1,speedStat:1,speedValue:1,speedModifier:1,
 pupilsCount:0,currentTournamentStepWatched:0,fightsLeft:6,victories:0,tournamentWins:0,deletedAt:null};
const profile={id:'22222222-2222-4222-8222-222222222222',name:'Directory user',createdAt:'2026-10-25',lastSeen:'2026-11-01',
 bannedAt:null,brutes:[],achievements:[],lang:'en',gold:0,bruteLimit:3};
const clan={id:'33333333-3333-4333-8333-333333333333',name:'Directory clan',deletedAt:null,
 limit:10,points:0,elo:1000,boss:'GoldClaw',damageOnBoss:0,participateInClanWar:false,brutes:[]};
let banned=Array.from({length:21},(_,i)=>({id:'user-'+i,name:'Player '+String(i).padStart(2,'0'),bannedAt:'2026-11-01',banReason:'spam'}));
const words=Array.from({length:21},(_,i)=>({id:'word-'+i,word:'Word '+String(i).padStart(2,'0')}));
function list(kind, data, page, query) {
  fixture.listRequests.push([kind,page,query]);
  const {filter,sort}=query;
  const matching=filter ? data.filter(row=>{
   const value=String(row[filter.field]??'');
   if(filter.operator==='isEmpty') return value==='';
   if(filter.operator==='isAnyOf') return filter.value.includes(value);
   return value.toLowerCase().includes(filter.value.replace(/^USER-/i,'').toLowerCase());
  }) : [...data];
  if(sort) matching.sort((a,b)=>String(a[sort.field]).localeCompare(String(b[sort.field]))*(sort.direction==='asc'?1:-1));
  return {rows:matching.slice(page*20,(page+1)*20),hasNext:matching.length>(page+1)*20};
}
const fixture={
 requests:[],logRequests:[],listRequests:[],opened:[],grants:[],maintenance:0,failed:false,accepted:false,banListFailed:false,fingerprintRequests:0,
 Tournament:{async isGlobalTournamentValid(){return {isValid:true};},async deleteDaily(){fixture.maintenance++;}},
 Admin:{
  async bannedUsers(page, query){
   if(!fixture.banListFailed){fixture.banListFailed=true;throw Error('Simulated banned-user request failure');}
   return list('bans',banned,page,query);
  },
  async bannedWords(page, query){return list('words',words,page,query);},
  async users(page, query, search){
   const rows=!search||profile.name.toLowerCase().includes(search.toLowerCase())
    ||profile.id===search.replace(/^USER-/i,'')?[profile]:[];
   const result=list('users',rows,page,query);
   fixture.listRequests.at(-1).push(search);
   return result;
  },
  async brutes(page, query){return list('brutes',[brute],page,query);},
  async clans(page, query){return list('clans',[clan],page,query);},
 },
 User:{
  disconnect:Server.User.disconnect,
  authenticate(){return new Promise((resolve,reject)=>{
   fixture.finishAuthentication=error=>{
    if(error){reject(error);return;}
    resolve({user:{admin:true,name:'Administrator',termsAccepted:true,brutes:[],notifications:[],gold:0},
      modifiers:{},currentEvent:null,version:fixture.version});
   };
  });},
  async getNextModifiers(){return {};},
  async knownFingerprintsList(){fixture.fingerprintRequests++;return [
   {id:'first',description:'iOS',createdAt:'2026-11-01'},
   {id:'second',description:'Android',createdAt:'2026-11-01'},
  ];},
  async unban({userId}){banned=banned.filter(user=>user.id!==userId);},
  async getForAdmin({identifier}){fixture.opened.push(['user',identifier]);return {user:profile,securityHistory:[],banHistory:[],duplicates:[]};},
  async multipleAccounts(){return {cases:[],nextCursor:null};},
 },
 Clan:{async getForAdmin(id){fixture.opened.push(['clan',id]);return clan;}},
 UserLog:{
  async list(params){
   fixture.logRequests.push(params);
   const {page,grid}=params;
   const type=grid.filter?.value==='2026-11-02'?'BANNED':undefined;
   return {
    logs:Array.from({length:page===1&&!type?20:1},(_,i)=>({id:String(i),userId:params.userIds[0],date:'2026-11-01',
     user:{name:'Log '+((page-1)*20+i)},brute:{name:'Zoila'},
     type:type??(page===1&&i===0?'CREATE_BRUTE':'CONNECT')})),
    hasNext:page===1&&!type,
   };
  },
 },
 Brute:{async getForAdmin(){return {brute,duplicates:[]};},async grantXP(id,target){fixture.grants.push({id,target});return {xp:26,addedXP:24};}},
 BruteReport:{
  async list(status,cursor){
   fixture.requests.push({status,cursor});
   await new Promise(r=>setTimeout(r,status==='accepted'?180:30));
   if(cursor==='20'&&!fixture.failed){fixture.failed=true;throw Error('Simulated failure');}
   if(status==='rejected')return {reports:[],nextCursor:null};
   const start=Number(cursor||0);
   const reports=Array.from({length:20},(_,i)=>({id:String(start+i),count:1,bruteName:'Reported-'+(start+i),date:'2026-11-01',users:[]}));
   return {reports:fixture.accepted&&status==='pending'?reports.filter(row=>row.id!=='0'):reports,nextCursor:start===0?'20':null};
  },async accept(){await new Promise(r=>setTimeout(r,20));fixture.accepted=true;}
 }};
export default fixture;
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
    name: 'clan-admin-fixture',
    enforce: 'pre',
    resolveId(source) {
      if (source === '/dashboard-entry.jsx' || source === 'virtual:dashboard-data') {
        return '\0' + source;
      }

      const mocks = {
        '/hooks/useServer': 'server',
        '/hooks/useFingerprint': 'fingerprint',
        '/hooks/useLanguage': 'language',
        '/components/Brute/Body/BruteRender': 'portrait',
      };

      if (source === './useLanguage') {
        return '\0dashboard-language';
      }

      if (source === './useServer') {
        return '\0dashboard-server';
      }

      if (source === './useFingerprint') {
        return '\0dashboard-fingerprint';
      }

      for (const [suffix, name] of Object.entries(mocks)) {
        if (source.endsWith(suffix) || source.endsWith(suffix.slice(1))) {
          return '\0dashboard-' + name;
        }
      }

    },
    load(id) {
      switch (id) {
        case '\0/dashboard-entry.jsx': return entry;
        case '\0virtual:dashboard-data': return data;
        case '\0dashboard-server': return 'import fixture from "virtual:dashboard-data"; export const useServer=()=>fixture;';
        case '\0dashboard-fingerprint': return 'const fingerprint={loading:location.search==="?session-probe",id:"fingerprint",eventId:"event",data:{}}; export const useFingerprint=()=>fingerprint;';
        case '\0dashboard-language': return 'export const useLanguage=()=>({language:"en",setLanguage(){}});';
        case '\0dashboard-portrait': return 'export const BruteRender=()=>null;';
        default: return null;
      }
    },
  }],
});

const sessionCookie = '__Host-labrute-session';
const sessionAttributes = 'Path=/; Secure; HttpOnly; SameSite=Lax';

server.middlewares.use('/fixture-session', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(req.headers.cookie?.split('; ').includes(`${sessionCookie}=staff-session`) ?? false));
});

server.middlewares.use('/api/csrf', (_req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ csrfToken: 'fixture-csrf-token' }));
});

server.middlewares.use('/api/user/disconnect', (_req, res) => {
  res.setHeader('Set-Cookie', `${sessionCookie}=; Max-Age=0; ${sessionAttributes}`);
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ message: 'Disconnected' }));
});

server.middlewares.use('/dashboard-fixture', async (_req, res) => {
  res.setHeader('Set-Cookie', `${sessionCookie}=staff-session; ${sessionAttributes}`);
  res.setHeader('Content-Type', 'text/html');
  res.end(await server.transformIndexHtml('/dashboard-fixture', '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><pre id="result"></pre><script type="module" src="/dashboard-entry.jsx"></script></body></html>'));
});
await server.listen();
const screenshots = resolve('../test-results/admin-dashboard');

mkdirSync(screenshots, { recursive: true });
const browserDirectory = mkdtempSync(join(tmpdir(), 'labrute-dashboard-browser-'));

const pause = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
let browser;
let socket;

try {
  browser = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
    '--user-data-dir=' + browserDirectory, '--remote-debugging-port=0', 'about:blank',
  ], {
    windowsHide: true,
    stdio: 'ignore',
  });
  let port;

  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      port = readFileSync(join(browserDirectory, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      break;
    } catch {
      await pause(50);
    }
  }

  assert.ok(port, 'Chrome did not start');
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json')).json();

  socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolveOpen, reject) => {
    socket.addEventListener('open', resolveOpen, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const pending = new Map();
  let sequence = 0;

  socket.addEventListener('message', ({ data: message }) => {
    const result = JSON.parse(message);

    if (result.id) {
      const request = pending.get(result.id);

      pending.delete(result.id);

      if (result.error) {
        request.reject(new Error(JSON.stringify(result.error)));
      } else {
        request.resolve(result.result);
      }
    }
  });

  const command = (method, params = {}) => new Promise((resolveCommand, reject) => {
    const id = ++sequence;

    pending.set(id, {
      resolve: resolveCommand,
      reject,
    });
    socket.send(JSON.stringify({
      id,
      method,
      params,
    }));
  });

  const [width, height] = (process.env.DASHBOARD_WINDOW_SIZE || '1440,1000').split(',').map(Number);

  await command('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 600,
  });
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/dashboard-fixture';

  const checkPage = async (target) => {
    await command('Page.navigate', { url: target });
    let result;

    for (let attempt = 0; attempt < 500; attempt++) {
      const evaluation = await command('Runtime.evaluate', {
        expression: `location.href === ${JSON.stringify(target)} && document.getElementById('result')?.textContent`,
        returnByValue: true,
      });

      result = evaluation.result.value;

      if (result) {
        break;
      }

      await pause(50);
    }

    assert.equal(result, 'passed');
  };

  await checkPage(url);
  const screenshot = await command('Page.captureScreenshot');

  writeFileSync(join(screenshots, width < 600 ? 'mobile.png' : 'desktop.png'), Buffer.from(screenshot.data, 'base64'));
  await checkPage(url + '?theme-reload');
  const themeScreenshot = await command('Page.captureScreenshot');

  writeFileSync(join(screenshots, width < 600 ? 'theme-mobile.png' : 'theme-desktop.png'),
    Buffer.from(themeScreenshot.data, 'base64'));
  await command('Runtime.evaluate', { expression: 'document.getElementById("theme-hex-color").focus()' });

  const tabKey = {
    key: 'Tab',
    code: 'Tab',
    windowsVirtualKeyCode: 9,
  };

  await command('Input.dispatchKeyEvent', {
    ...tabKey,
    type: 'rawKeyDown',
  });
  await command('Input.dispatchKeyEvent', {
    ...tabKey,
    type: 'keyUp',
  });

  const keyboardOutline = await command('Runtime.evaluate', {
    expression: `(() => {
      const slider = document.activeElement;
      const pointer = slider?.querySelector('.react-colorful__pointer');
      return pointer ? [getComputedStyle(slider).outlineStyle, getComputedStyle(pointer).outlineStyle] : null;
    })()`,
    returnByValue: true,
  });

  assert.deepEqual(keyboardOutline.result.value, ['none', 'solid'], 'Keyboard focus should only outline the handle');
  await checkPage(url + '?session-probe');
  console.log('Dashboard browser: table pagination, filters, retries, theme, navigation, XP and session revocation passed at ' + width + 'px');

} finally {
  socket?.close();
  browser?.kill();

  if (browser && browser.exitCode === null) {
    await new Promise((resolveExit) => browser.once('exit', resolveExit));
  }

  await server.close();
  const target = realpathSync(browserDirectory);

  assert.equal(dirname(target), realpathSync(tmpdir()));
  assert.ok(basename(target).startsWith('labrute-dashboard-browser-'));
  rmSync(target, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100,
  });
}
