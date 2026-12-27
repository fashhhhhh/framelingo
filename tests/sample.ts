import type { Page } from '@playwright/test'
import type { Project, Cue } from '../src/model'
const id=()=>crypto.randomUUID()
export function sample(): Project {
  const script: [number, string, string][] = [
    [0, '今天和大家分享一个简单的手冲方法。', '今日は、手軽なハンドドリップの方法をご紹介します。'],
    [3, '先准备 15 克咖啡豆。', 'まず、コーヒー豆を15g用意します。'],
    [6, '把豆子磨到中细研磨的程度。', '豆は中細挽きにします。'],
    [10, '用热水打湿滤纸，再倒入咖啡粉。', 'お湯でフィルターをぬらし、粉を入れます。'],
    [14, '接下来，把咖啡粉表面轻轻铺平。', '次に、コーヒーの粉の表面を軽くならします。'],
    [18, '先倒入 30 克水，焖蒸 30 秒。', 'まずお湯を30g注ぎ、20秒蒸らします。'],
    [22, '等咖啡粉慢慢膨胀起来。', '粉がゆっくり膨らむのを待ちます。'],
    [26, '然后从中心开始，慢慢画圈注水。', '中心から円を描くように、ゆっくりお湯を注ぎます。'],
    [30, '注意不要直接冲在滤纸上。', 'ペーパーに直接お湯がかからないようにします。'],
    [34, '水流尽量保持稳定。', 'お湯の勢いを一定に保ちましょう。'],
    [38, '注水到 120 克左右，稍微停一下。', '約120gまで注いだら、少し待ちます。'],
    [42, '水位下降后，开始第二次注水。', '水位が下がったら、もう一度お湯を注ぎます。'],
    [46, '这次加到总量 225 克。', '今度は合計250gになるまで注ぎます。'],
    [50, '等水基本滴完，就可以取下滤杯。', 'お湯がほぼ落ちたら、ドリッパーを外します。'],
    [54, '轻轻摇晃分享壶，让浓度均匀。', 'サーバーを軽く揺らして、濃さを均一にします。'],
    [58, '倒进喜欢的杯子里。', 'お気に入りのカップに注ぎましょう。'],
    [62, '放凉一点，甜味会更明显。', '少し冷めると、甘みが際立ちます。'],
    [67, '试试看，找到你喜欢的味道。', 'ぜひ試して、好みの味を見つけてください。'],
  ]
  const cues = script.map(([time, zh, ja], i): Cue => ({
    id: id(), start: time * 1000, end: (script[i + 1]?.[0] ?? 72) * 1000,
    zh, ja, confirmed: i < 5, locked: i < 5, changed: false, exception: '', source: 'sample', version: 1,
  }))
  return { id:id(), revision:0, schemaVersion:1, name:'手冲咖啡入门', cues, mediaName:'', sample: true, selected: 5, duration: 72000,
    preferences:{tone:'polite',terms:[{zh:'焖蒸',ja:'蒸らし',variants:['蒸らします']}]}}
}


// Seed a saved legacy project for regression tests without exposing a demo in the product.
export async function openFixture(page:Page){
  const project=sample()
  if(page.url().includes('/framelingo/')){
    await page.evaluate(p=>new Promise<void>((resolve,reject)=>{
      const db=indexedDB.open('framelingo-v1',1)
      db.onupgradeneeded=()=>db.result.createObjectStore('projects')
      db.onerror=()=>reject(db.error)
      db.onsuccess=()=>{
        const tx=db.result.transaction('projects','readwrite')
        tx.objectStore('projects').put({project:{...p,revision:2},updated:Date.now()/1000,trash:false},p.id)
        tx.oncomplete=()=>{db.result.close();resolve()}
        tx.onabort=()=>reject(tx.error)
      }
    }),project)
  }else{
    for(const revision of [0,1])
      await page.request.put('/api/projects/'+project.id,{data:{...project,revision},failOnStatusCode:true})
  }
  await page.evaluate(id=>{location.hash='edit/'+id},project.id)
  await page.locator('.save.saved').waitFor()
}
