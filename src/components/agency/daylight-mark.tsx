/**
 * The hero's background body: one large disc that reads as the moon at night and the
 * sun in the morning. A shadow disc of the same size covers it from the outer side and
 * slides away as the page scrolls, so the crescent opens into a full, lit circle; a halo
 * and a bright rim gather around it towards morning. Every value comes from --kn-hero-*
 * custom properties painted by use-agency-motion.
 */
export function DaylightMark(){
  return <svg className="kn-daylight" viewBox="-500 -500 1000 1000" aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id="kn-daylight-body" cx="42%" cy="40%" r="68%">
        <stop offset="0" className="kn-daylight-stop-core"/>
        <stop offset="1" className="kn-daylight-stop-edge"/>
      </radialGradient>
      <radialGradient id="kn-daylight-halo" r="50%">
        <stop offset=".76" className="kn-daylight-halo-clear"/>
        <stop offset=".81" className="kn-daylight-halo-peak"/>
        <stop offset="1" className="kn-daylight-halo-clear"/>
      </radialGradient>
      <clipPath id="kn-daylight-disc"><circle r="400"/></clipPath>
    </defs>
    <circle className="kn-daylight-halo" r="500"/>
    <circle className="kn-daylight-earth" r="400"/>
    <g clipPath="url(#kn-daylight-disc)">
      <circle className="kn-daylight-body" r="400"/>
      <circle className="kn-daylight-shade" r="400"/>
    </g>
    <circle className="kn-daylight-rim" r="400"/>
  </svg>;
}
