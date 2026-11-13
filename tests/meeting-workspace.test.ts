import {describe,it,expect} from 'vitest';
import {nextMonday,meetingTextPages,meetingFileRole,meetingParticipants} from '../src/meeting-workspace';
describe('meeting defaults and bounded A4 content',()=>{
 it('defaults to Monday and moves a Monday meeting forward one week',()=>{expect(nextMonday('2026-11-13')).toBe('2026-11-16');expect(nextMonday('2026-11-16')).toBe('2026-11-16');expect(nextMonday('2026-11-16',true)).toBe('2026-11-23');});
 it('paginates Korean text within the form width without losing content',()=>{const text='가'.repeat(2000),pages=meetingTextPages(text);expect(pages.length).toBeGreaterThan(1);expect(pages.join('').replaceAll('\n','')).toBe(text);expect(pages.every(p=>p.split('\n').length<=24&&p.split('\n').every(l=>Array.from(l).length<=40))).toBe(true);});
 it('keeps scans separate from photos until combined PDF is explicitly classified',()=>{expect(meetingFileRole('회의록.pdf','application/pdf')).toBe('minutes');expect(meetingFileRole('서명부.pdf','application/pdf')).toBe('signatures');expect(meetingFileRole('회의사진.png','image/png')).toBe('photo');expect(meetingFileRole('scan.pdf','application/pdf')).toBe('other');});
});

it("maps position-first legacy lists to named signature columns",()=>{expect(meetingParticipants("교육원장, SYNTHETIC A\nSYNTHETIC B\t직원")).toEqual([{name:"SYNTHETIC A",position:"교육원장"},{name:"SYNTHETIC B",position:"직원"}]);});
