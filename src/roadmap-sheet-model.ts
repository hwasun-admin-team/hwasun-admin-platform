import { januaryGuides } from "./january-roadmap-guides";
import { opsDate } from "./operations-model";

export type SheetCategory = {id:string; title:string};
export type SheetPerson = {id:string; name:string; team:string};
export type SheetItem = {
  id:string; categoryId:string; title:string; idea:string; team:string; assigneeId:string;
  dueOn:string; priority:"우선"|"일반"|"나중"; status:"구상"|"진행"|"완료";
};
export type SheetDoc = {categories:SheetCategory[]; items:SheetItem[]};
export type SheetSnapshot = {revision:number; document:SheetDoc|null; canEdit:boolean; people:SheetPerson[]};
export type SheetDraft = {base:SheetDoc; revision:number; doc:SheetDoc; selected:string};

export function newSheetItem(categoryId:string):SheetItem {
  return {id:crypto.randomUUID(),categoryId,title:"",idea:"",team:"",assigneeId:"",dueOn:"",priority:"일반",status:"구상"};
}

export function initialSheet():SheetDoc {
  const areas=[...new Set(januaryGuides.map(guide=>guide.area))];
  const categories=areas.map((title,i)=>({id:"area-"+i,title}));
  const items=januaryGuides.map<SheetItem>((guide,i)=>({
    id:"guide-"+i,categoryId:categories[areas.indexOf(guide.area)].id,title:guide.title,
    idea:guide.reason+"\n\n첫 단계 · "+guide.weeks[0]+"\n완료 기준 · "+guide.goal,
    priority:guide.priority,status:"구상",team:["교육생 관리","교육운영","강사 관리"].includes(guide.area)?"교육팀":
      ["예산·회계","물품관리","급간식","문서·자료"].includes(guide.area)?"행정팀":"",
    assigneeId:"",dueOn:"",
  }));
  return {categories,items};
}

export function cleanSheet(doc:SheetDoc):SheetDoc {
  return {
    categories:doc.categories.map(row=>({...row,title:row.title.trim()})),
    items:doc.items.map(row=>({...row,title:row.title.trim(),idea:row.idea.trim(),team:row.team.trim()})),
  };
}

export function sheetProblem(doc:SheetDoc) {
  if (!doc.categories.length || doc.categories.length>60) return "분야는 1~60개로 구성하세요.";
  const seen=new Set<string>();
  for (const row of doc.categories) {
    if(!row.title.trim() || Array.from(row.title).length>100) return "분야 이름을 1~100자로 입력하세요.";
    if(seen.has(row.title.trim())) return "같은 분야 이름이 있습니다. 다른 이름을 입력하세요.";
    seen.add(row.title.trim());
  }
  if(doc.items.length>250) return "과제는 250개까지 저장할 수 있습니다.";
  const invalid=doc.items.find(item=>!item.title.trim() || Array.from(item.title).length>140 || Array.from(item.idea).length>600 ||
    Array.from(item.team).length>30 || item.dueOn && !opsDate(item.dueOn) || !doc.categories.some(c=>c.id===item.categoryId));
  if(invalid) return "과제명과 분야, 기한을 확인하세요. 과제명은 140자, 아이디어는 600자까지 입력할 수 있습니다.";
  return "";
}

export function isSnapshot(value:unknown):value is SheetSnapshot {
  if(!value || typeof value!=="object")return false;
  const v=value as SheetSnapshot;
  const strings=(obj:unknown,keys:string[])=>!!obj && typeof obj==="object" &&
    keys.every(key=>typeof (obj as Record<string,unknown>)[key]==="string");
  if(!Number.isInteger(v.revision)||v.revision<0||typeof v.canEdit!=="boolean"||!Array.isArray(v.people)||
     !v.people.every(p=>strings(p,["id","name","team"])))return false;
  const doc=v.document;
  if(doc===null)return v.revision===0;
  return !!doc && Array.isArray(doc.categories)&&Array.isArray(doc.items)&&
    doc.categories.every(c=>strings(c,["id","title"]))&&
    doc.items.every(i=>strings(i,["id","title","idea","team","assigneeId","categoryId","dueOn","priority","status"])
      &&["구상","진행","완료"].includes(i.status)&&["우선","일반","나중"].includes(i.priority))&&!sheetProblem(doc);
}

// PostgreSQL jsonb does not preserve the client's object key order.
const normalized=(value:unknown)=>JSON.stringify(value,(_,v)=>v&&typeof v==="object"&&!Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
const equal=(a:unknown,b:unknown)=>normalized(a)===normalized(b);

export function reconcileSheet(draft:SheetDraft, latest:SheetDoc) {
  const conflicts:string[]=[];
  function combine<T extends SheetCategory>(old:T[],mine:T[],theirs:T[]) {
    const byId=(rows:T[])=>new Map(rows.map(row=>[row.id,row]));
    const base=byId(old), local=byId(mine), remote=byId(theirs);
    const merged:T[]=[];
    for(const id of new Set([...remote.keys(),...local.keys()])) {
      const a=base.get(id), b=local.get(id), c=remote.get(id);
      if (!equal(a,b)&&!equal(a,c)&&!equal(b,c)) conflicts.push(b?.title||c?.title||"이름 없는 과제");
      const value=equal(a,b)?c:b;
      if(value)merged.push(value);
    }
    return merged;
  }
  const categories=combine(draft.base.categories,draft.doc.categories,latest.categories);
  const items=combine(draft.base.items,draft.doc.items,latest.items);
  if(items.some(item=>!categories.some(c=>c.id===item.categoryId)))conflicts.push("과제의 분야가 바뀌었습니다.");
  return {doc:{categories,items},conflicts};
}
