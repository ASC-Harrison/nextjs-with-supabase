// Recognize GTINs and GS1 UDI fields; do not guess variable-length fields.
function validGTIN(value:string){if(!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(value))return false;const d=value.split("").map(Number);const check=d.pop()!;return (10-d.reverse().reduce((sum,n,i)=>sum+n*(i%2===0?3:1),0)%10)%10===check;}
function expiry(value?:string){if(!value||!/^\d{6}$/.test(value))return null;const y=2000+Number(value.slice(0,2)),m=Number(value.slice(2,4)),d=Number(value.slice(4,6));if(m<1||m>12)return null;const last=new Date(Date.UTC(y,m,0)).getUTCDate();if(d>last)return null;return new Date(Date.UTC(y,m-1,d||last)).toISOString().slice(0,10);}
export function parseSupplyBarcode(input:string){
 const original=input.trim().replace(/^\][A-Za-z][0-9]/,"");
 // Some GS1 DataMatrix readers return a leading FNC1/group separator.
 // Strip only recognized leading separators, and only for a valid GS1 product identifier.
 const candidate=original.replace(/^[\u001d\u241d]+/i,"");
 const raw=(candidate.startsWith("01")&&validGTIN(candidate.slice(2,16)))||(candidate.startsWith("(01)")&&validGTIN(candidate.slice(4,18)))?candidate:original;
 if(!raw||raw.length>500)throw new Error("Scan a valid product barcode.");
 const fields:Record<string,string>={};let gtin:string|undefined;
 if(raw.startsWith("(01)")){
  const matches=Array.from(raw.matchAll(/\((\d{2,4})\)([^()]*)/g));for(const m of matches)fields[m[1]]=m[2].trim();gtin=fields["01"];
 }else if(raw.startsWith("01")&&raw.length>=16&&validGTIN(raw.slice(2,16))){
  gtin=raw.slice(2,16);let rest=raw.slice(16);
  while(rest.length){if(rest.charCodeAt(0)===29){rest=rest.slice(1);continue;}const ai=rest.slice(0,2);rest=rest.slice(2);if(["17","11","15","13"].includes(ai)){if(!/^\d{6}/.test(rest))break;fields[ai]=rest.slice(0,6);rest=rest.slice(6);}else if(ai==="10"||ai==="21"){const sep=rest.indexOf(String.fromCharCode(29));const value=sep<0?rest:rest.slice(0,sep);if(value.length>20||!value)break;fields[ai]=value;rest=sep<0?"":rest.slice(sep+1);}else break;}
 }else if(validGTIN(raw))gtin=raw;
 const standardized=gtin&&validGTIN(gtin);
 return {code:standardized?"GTIN:"+gtin!.padStart(14,"0"):"RAW:"+raw,lot:standardized?fields["10"]||null:null,serial:standardized?fields["21"]||null:null,expiry:standardized?expiry(fields["17"]):null,kind:standardized?"GTIN / GS1":"Exact manufacturer code"};
}
