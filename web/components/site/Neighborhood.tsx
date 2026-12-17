'use client'
import { useEffect, useState } from 'react'
import { MoonStar, Pause, Play, Sun } from 'lucide-react'

// Ported from src/Neighborhood.tsx. Changed only: client directive, and storage and
// matchMedia reads moved from state initialisers into an effect.
// The painting is 2172 × 724. Everything shares a half-resolution coordinate
// system so panes, porch lights and halos stay registered through every crop.
const rooms = [
  [[430,199,16,33],[451,199,21,33],[477,199,17,32]],
  [[694,111,20,40],[673,116,9,36],[726,115,8,36]],
  [[927,113,18,31],[950,113,25,31],[979,113,17,31]],
  [[524,203,9,28],[541,203,17,24],[570,203,8,26]],
  [[693,187,21,45],[673,189,9,43],[725,188,8,42]],
  [[758,199,10,25],[775,199,7,25]],
  [[475,143,16,19],[495,143,16,19],[515,143,16,19]],
  [[916,196,16,32],[936,190,19,38],[960,194,16,34]],
]
const lanterns = [[845,160,1],[551,196,.36],[776,186,.38]]
const stars = [[680,18],[722,11],[745,55],[786,65],[800,12],[844,28],[863,46],[896,13],[927,42],[962,54],[1004,29],[822,68],[857,9],[689,39]]
const leaves = [[305,90],[368,104],[427,69],[494,36],[581,34],[632,24],[932,9],[1003,29]]
const fireflies = Array.from({length:38},(_,i)=>({
  x:278+i*317%806,y:143+i*491%175,r:1.1+i*53%17/10
}))

function Butterfly({x,y,scale}:{x:number;y:number;scale:number}) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}>
    <g className="nh-butterfly">
      {[-1,1].map(side=><g key={side} transform={`scale(${side} 1)`}>
        <g className="nh-wing">
          <path d="M0 0C4-8 17-14 15-7Q14 0 9 1C16 9 4 12 0 1Z" fill="#ffac24" stroke="#63380b" strokeWidth="1.8"/>
          <path d="M0 0L9 1M0 0L11-6M0 1L7 6" stroke="#ad5020" fill="none"/>
          <circle cx="12" cy="-7" r="1.4" fill="#fff7dc"/>
        </g>
      </g>)}
      <ellipse rx="1.4" ry="6" fill="#513412"/>
    </g>
  </g>
}

function preference(name:string) {
  try { return localStorage.getItem('isotara-scene-'+name)==='yes' }
  catch { return false }
}
function remember(name:string,on:boolean) {
  try { localStorage.setItem('isotara-scene-'+name,on?'yes':'no') }
  catch { /* Controls still work in storage-restricted browsers. */ }
}

export default function Neighborhood() {
  // The server and the first client render show the daytime, playing scene. The saved
  // preferences are read after mount, so the two renders are identical.
  const [evening,setEvening] = useState(false)
  const [paused,setPaused] = useState(false)
  useEffect(()=>{
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const change = ()=>setPaused(motion.matches || preference('paused'))
    setEvening(preference('evening'))
    change()
    motion.addEventListener('change',change)
    return ()=>motion.removeEventListener('change',change)
  },[])
  const motionLabel = paused?'Play neighborhood animation':'Pause neighborhood animation'
  return <>
    <svg aria-hidden="true" className="neighborhood" data-evening={evening} data-paused={paused}
      viewBox="0 0 1086 362" preserveAspectRatio="xMaxYMin slice">
      <defs>
        <radialGradient id="nh-sun">
          <stop stopColor="#fffac0" stopOpacity=".89"/>
          <stop offset=".22" stopColor="#ffca65" stopOpacity=".5"/>
          <stop offset="1" stopColor="#ffbe55" stopOpacity="0"/>
        </radialGradient>
        <radialGradient id="nh-moon">
          <stop stopColor="#fffcec" stopOpacity=".93"/>
          <stop offset=".28" stopColor="#f3eaff" stopOpacity=".44"/>
          <stop offset="1" stopColor="#e6dfff" stopOpacity="0"/>
        </radialGradient>
        <linearGradient id="nh-sky" x2="0" y2="1">
          <stop stopColor="#282955" stopOpacity=".59"/>
          <stop offset=".21" stopColor="#795d99" stopOpacity=".22"/>
          <stop offset=".41" stopColor="#ffc287" stopOpacity=".12"/>
          <stop offset=".77" stopColor="#102650" stopOpacity=".08"/>
        </linearGradient>
        <filter id="nh-blue-hour" colorInterpolationFilters="sRGB">
          <feComponentTransfer>
            <feFuncR type="table" tableValues=".02 .045 .15 .29 .56"/>
            <feFuncG type="table" tableValues=".03 .14 .24 .32 .51"/>
            <feFuncB type="table" tableValues=".15 .28 .39 .55 .84"/>
          </feComponentTransfer>
        </filter>
        <pattern id="nh-glass" width="7" height="10" patternUnits="userSpaceOnUse">
          <rect width="6.2" height="9" rx=".7" fill="#ffd477"/>
        </pattern>
      </defs>
      <image href="/neighborhood.webp" width="1086" height="362"/>
      <g className="nh-day">
        <circle className="nh-haze" cx="768" cy="26" r="112" fill="url(#nh-sun)"/>
        <Butterfly x={357} y={160} scale={1}/>
        <Butterfly x={715} y={245} scale={.69}/>
        {leaves.map(([x,y],i)=><g key={i} transform={`translate(${x} ${y})`}>
          <g className="nh-fall" style={{animationDelay:-i*3.17+'s',animationDuration:7+i%4+'s'}}>
            <path className="nh-leaf" fill={['#e2922d','#af9927','#f9c049'][i%3]} d="M-8 0Q-3-7 8 0Q0 7-8 0Z"/>
          </g>
        </g>)}
      </g>
      <g className="nh-dusk">
        <image href="/neighborhood.webp" width="1086" height="362" filter="url(#nh-blue-hour)"/>
        <rect width="1086" height="362" fill="url(#nh-sky)"/>
        <circle cx="768" cy="26" r="86" fill="url(#nh-moon)"/>
        <circle cx="768" cy="26" r="15.5" fill="#fff7d4"/>
        {stars.map(([x,y],i)=><circle key={i} className="nh-star" cx={x} cy={y} r={i%3===0?1.8:1.1} fill="white" style={{animationDelay:-i*.83+'s'}}/>)}
        {rooms.map((panes,i)=><g className="nh-room" key={i} style={{transitionDelay:evening ? .28+i*.085+'s':'0s'}}>
          {panes.map(([x,y,w,h])=><g key={x} opacity={.67+x%3*.12}>
            <rect x={x} y={y} width={w} height={h} fill="url(#nh-glass)"/>
            <ellipse cx={x+w/2} cy={y+h/2} rx={w+18} ry={h+9} fill="url(#nh-sun)" opacity=".65"/>
          </g>)}
        </g>)}
        {lanterns.map(([x,y,s])=><g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
          <path fill="#fff5b2" d="M-8-7H7L4 9H-4Z"/>
          <circle className="nh-haze" r="78" fill="url(#nh-sun)"/>
        </g>)}
        {fireflies.map(({x,y,r},i)=><g key={i} transform={`translate(${x} ${y})`}>
          <g className="nh-fly" style={{animationDuration:4.7+i%7+'s',animationDelay:-i*2.31+'s'}}>
            <circle r={r*6} fill="url(#nh-sun)"/><circle r={r} fill="#ffffbf"/>
          </g>
        </g>)}
      </g>
    </svg>
    <aside className="nh-controls" aria-label="Neighborhood lighting and motion">
      <button type="button" title={evening?'Return to daylight':'Evening lights'} aria-label="Evening lights" aria-pressed={evening}
        onClick={()=>{remember('evening',!evening);setEvening(!evening)}}>
        {evening?<Sun size={16}/>:<MoonStar size={16}/>}
      </button>
      <button type="button" aria-label={motionLabel} title={motionLabel}
        onClick={()=>{remember('paused',!paused);setPaused(!paused)}}>
        {paused?<Play size={13} fill="currentColor"/>:<Pause size={13} fill="currentColor"/>}
      </button>
    </aside>
  </>
}
