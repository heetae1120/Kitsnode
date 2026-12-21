export function ProductDiagram() {
  return (
    <figure className="knProductPair">
      <svg
        className="knDraft"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 800 514"
        fill="none"
        stroke="#1b497d"
        strokeWidth="2.6"
        strokeLinejoin="round"
        strokeLinecap="round"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id="knPaper" x2="0.9" y2="0.5">
            <stop stopColor="#f1f7ff" />
            <stop offset="0.62" stopColor="#fff" />
            <stop offset="1" stopColor="#e1eeff" />
          </linearGradient>
          <linearGradient id="knSide">
            <stop stopColor="#d0e3fa" />
            <stop offset=".09" stopColor="#fafdff" />
            <stop offset=".54" stopColor="#eef5ff" />
            <stop offset=".70" stopColor="#e1edff" />
            <stop offset=".79" stopColor="#bed7fa" />
            <stop offset=".94" stopColor="#c8def9" />
            <stop offset="1" stopColor="#edf6ff" />
          </linearGradient>
          <linearGradient id="knSteel">
            <stop stopColor="#8bb1df" />
            <stop offset=".3" stopColor="#f8fcff" />
            <stop offset=".58" stopColor="#e4f0ff" />
            <stop offset=".77" stopColor="#abc9f0" />
            <stop offset="1" stopColor="#80abe7" />
          </linearGradient>
          <pattern id="knHatch" width="9" height="9" patternUnits="userSpaceOnUse">
            <path d="M-1 1L1-1M0 9L9 0M8 10L10 8" stroke="#3b75bf" strokeWidth="1" opacity=".36" />
          </pattern>
          <pattern id="knGrid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M0 40V0H40" stroke="#4785c9" strokeWidth="1.4" opacity=".28" />
          </pattern>
          <radialGradient id="knFade">
            <stop offset=".45" stopColor="white" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </radialGradient>
          <mask id="knBoundary">
            <rect x="0" y="0" width="800" height="514" fill="url(#knFade)" stroke="none" />
          </mask>
        </defs>
        <g className="knGuides" strokeWidth="1.3" stroke="#5089c5">
          <rect width="800" height="514" fill="url(#knGrid)" mask="url(#knBoundary)" stroke="none" />
          <path
            d="M38 100H355 M38 400H355 M452 146H758 M452 301H758 M200 15V482 M600 56V464"
            strokeDasharray="10 8 1 8"
            opacity=".62"
          />
          <path
            d="M33 100H47M40 93V107 M353 100H367M360 93V107 M33 400H47M40 393V407 M353 400H367M360 393V407 M433 146H447M440 139V153 M753 146H767M760 139V153 M433 301H447M440 294V308 M753 301H767M760 294V308"
            opacity=".9"
          />
        </g>
        <g className="knBank">
          <path
            d="M83.67 86.32C83.67 94.97 91.72 102.77 105.3 107.3L223.2 146.6C246.56 154.39 279.18 150.39 296.05 137.67L306.45 129.83C312.87 124.99 316.33 119.34 316.33 113.68L316.33 413.68C316.33 419.34 312.87 424.99 306.45 429.83L296.05 437.67C279.18 450.39 246.56 454.39 223.2 446.6L105.3 407.3C91.72 402.77 83.67 394.97 83.67 386.32Z"
            fill="url(#knSide)"
            stroke="none"
          />
          <path
            d="M223.2 146.6C246.56 154.39 279.18 150.39 296.05 137.67L306.45 129.83C312.87 124.99 316.33 119.34 316.33 113.68L316.33 413.68C316.33 419.34 312.87 424.99 306.45 429.83L296.05 437.67C279.18 450.39 246.56 454.39 223.2 446.6Z"
            fill="url(#knHatch)"
            stroke="none"
          />
          <path
            d="M83.67 86.32v300L83.67 386.32C83.67 394.97 91.72 402.77 105.3 407.3L223.2 446.6C246.56 454.39 279.18 450.39 296.05 437.67L306.45 429.83C312.87 424.99 316.33 419.34 316.33 413.68L316.33 113.68"
            className="knOutline"
            pathLength="1"
          />
          <path
            d="M83.67 93.32C83.67 101.97 91.72 109.77 105.3 114.3L223.2 153.6C246.56 161.39 279.18 157.39 296.05 144.67L306.45 136.83C312.87 131.99 316.33 126.34 316.33 120.68 M83.67 379.32C83.67 387.97 91.72 395.77 105.3 400.3L223.2 439.6C246.56 447.39 279.18 443.39 296.05 430.67L306.45 422.83C312.87 417.99 316.33 412.34 316.33 406.68"
            className="knHair"
            stroke="#5584be"
            strokeWidth="1.4"
          />
          <g transform="matrix(0.9 0.3 0.65 -0.49 200 100)">
            <rect x="-112.5" y="-55" width="225" height="110" rx="47" fill="url(#knPaper)" />
          </g>
          <path
            d="M83.67 102.32C83.67 110.97 91.72 118.77 105.3 123.3L223.2 162.6C246.56 170.39 279.18 166.39 296.05 153.67L306.45 145.83C312.87 140.99 316.33 135.34 316.33 129.68"
            className="knDetail"
            stroke="#3a649b"
            strokeWidth="1.85"
          />
          <g transform="matrix(0.9 0.3 0.65 -0.49 200 100)">
            <g transform="translate(-62 0)">
              <rect
                x="-23"
                y="-12"
                width="46"
                height="24"
                rx="12"
                fill="#e2eeff"
                className="knHair"
                stroke="#5584be"
                strokeWidth="1.4"
              />
              <rect x="-20" y="-9" width="40" height="18" rx="9" fill="#1a406c" stroke="#14365a" />
              <rect x="-16" y="-2.5" width="32" height="5" rx="2.5" fill="#a6dcff" stroke="none" />
            </g>
            <g transform="translate(-10 0)">
              <rect
                x="-23"
                y="-12"
                width="46"
                height="24"
                rx="12"
                fill="#e2eeff"
                className="knHair"
                stroke="#5584be"
                strokeWidth="1.4"
              />
              <rect x="-20" y="-9" width="40" height="18" rx="9" fill="#1a406c" stroke="#14365a" />
              <rect x="-16" y="-2.5" width="32" height="5" rx="2.5" fill="#a6dcff" stroke="none" />
            </g>
            <g transform="translate(54 0)">
              <rect
                x="-31.5"
                y="-16.5"
                width="63"
                height="33"
                rx="6"
                fill="#e2eeff"
                className="knHair"
                stroke="#5584be"
                strokeWidth="1.4"
              />
              <rect x="-28.5" y="-13.5" width="57" height="27" rx="3" fill="#1a406c" stroke="#14365a" />
              <rect x="-24.5" y="-2.5" width="49" height="5" rx="2.5" fill="#ffa25f" stroke="none" />
            </g>
          </g>
          <g transform="matrix(0.9 0.3 0 1 164.25 126.95)">
            <g stroke="none" fill="#1c70e5">
              <rect
                className="knLed"
                x="-45"
                y="42"
                width="18"
                height="7.2"
                rx="3.6"
                style={{ animationDelay: '290ms' }}
              />
              <rect
                className="knLed"
                x="-21"
                y="42"
                width="18"
                height="7.2"
                rx="3.6"
                style={{ animationDelay: '385ms' }}
              />
              <rect
                className="knLed"
                x="3"
                y="42"
                width="18"
                height="7.2"
                rx="3.6"
                style={{ animationDelay: '480ms' }}
              />
              <rect
                className="knLed"
                x="27"
                y="42"
                width="18"
                height="7.2"
                rx="3.6"
                style={{ animationDelay: '575ms' }}
              />
            </g>
            <path
              d="M10 111L-28 158H-5L-14 190L27 141H4Z"
              stroke="#2367c5"
              fill="#d8eaff"
              strokeWidth="3.5"
            />
          </g>
          <g transform="matrix(.65 -.49 0 1 301.25 133.75)">
            <rect x="-7" y="41" width="21" height="41" rx="10.5" fill="#e8f3ff" />
            <path d="M3 52V70" stroke="#508bd9" strokeWidth="2" />
          </g>
        </g>
        <g className="knPlug">
          <g transform="translate(556 327.34)">
            <path d="M-12 -20H12V90 C12 103 -12 103 -12 90Z" fill="url(#knSteel)" />
            <path d="M-12 65 Q0 73 12 65" className="knDetail" stroke="#3a649b" strokeWidth="1.85" />
            <path d="M-5 72V89" stroke="#fff" strokeWidth="3" />
          </g>
          <g transform="translate(644 356.66)">
            <path d="M-12 -20H12V90 C12 103 -12 103 -12 90Z" fill="url(#knSteel)" />
            <path d="M-12 65 Q0 73 12 65" className="knDetail" stroke="#3a649b" strokeWidth="1.85" />
            <path d="M-5 72V89" stroke="#fff" strokeWidth="3" />
          </g>
          <path
            d="M512.24 299.09C512.24 307.36 519.95 314.84 532.95 319.17L585.15 336.57C607.52 344.03 638.75 340.2 654.9 328.02L678.3 310.38C684.45 305.74 687.76 300.33 687.76 294.91L687.76 342.91C687.76 348.33 684.45 353.74 678.3 358.38L654.9 376.02C638.75 388.2 607.52 392.03 585.15 384.57L532.95 367.17C519.95 362.84 512.24 355.36 512.24 347.09Z"
            fill="url(#knSteel)"
            stroke="none"
          />
          <path
            d="M585.15 336.57C607.52 344.03 638.75 340.2 654.9 328.02L678.3 310.38C684.45 305.74 687.76 300.33 687.76 294.91L687.76 342.91C687.76 348.33 684.45 353.74 678.3 358.38L654.9 376.02C638.75 388.2 607.52 392.03 585.15 384.57Z"
            fill="url(#knHatch)"
            stroke="none"
          />
          <path
            d="M512.24 299.09v48L512.24 347.09C512.24 355.36 519.95 362.84 532.95 367.17L585.15 384.57C607.52 392.03 638.75 388.2 654.9 376.02L678.3 358.38C684.45 353.74 687.76 348.33 687.76 342.91L687.76 294.91"
            className="knOutline"
            pathLength="1"
          />
          <path
            d="M512.24 306.09C512.24 314.36 519.95 321.84 532.95 326.17L585.15 343.57C607.52 351.03 638.75 347.2 654.9 335.02L678.3 317.38C684.45 312.74 687.76 307.33 687.76 301.91 M512.24 340.09C512.24 348.36 519.95 355.84 532.95 360.17L585.15 377.57C607.52 385.03 638.75 381.2 654.9 369.02L678.3 351.38C684.45 346.74 687.76 341.33 687.76 335.91"
            className="knHair"
            stroke="#5584be"
            strokeWidth="1.4"
          />
          <g transform="matrix(0.9 0.3 0.65 -0.49 600 297)">
            <rect x="-74" y="-63" width="148" height="126" rx="45" fill="url(#knPaper)" />
          </g>
          <path
            d="M484.95 153.04C484.95 158.93 490.43 164.24 499.67 167.32L599.58 200.63C615.48 205.93 637.69 203.2 649.17 194.54L708.33 149.96C712.7 146.66 715.05 142.81 715.05 138.96L715.05 293.96C715.05 297.81 712.7 301.66 708.33 304.96L649.17 349.54C637.69 358.2 615.48 360.93 599.58 355.63L499.67 322.32C490.43 319.24 484.95 313.93 484.95 308.04Z"
            fill="url(#knSide)"
            stroke="none"
          />
          <path
            d="M599.58 200.63C615.48 205.93 637.69 203.2 649.17 194.54L708.33 149.96C712.7 146.66 715.05 142.81 715.05 138.96L715.05 293.96C715.05 297.81 712.7 301.66 708.33 304.96L649.17 349.54C637.69 358.2 615.48 360.93 599.58 355.63Z"
            fill="url(#knHatch)"
            stroke="none"
          />
          <path
            d="M484.95 153.04v155L484.95 308.04C484.95 313.93 490.43 319.24 499.67 322.32L599.58 355.63C615.48 360.93 637.69 358.2 649.17 349.54L708.33 304.96C712.7 301.66 715.05 297.81 715.05 293.96L715.05 138.96"
            className="knOutline"
            pathLength="1"
          />
          <path
            d="M484.95 160.04C484.95 165.93 490.43 171.24 499.67 174.32L599.58 207.63C615.48 212.93 637.69 210.2 649.17 201.54L708.33 156.96C712.7 153.66 715.05 149.81 715.05 145.96 M484.95 301.04C484.95 306.93 490.43 312.24 499.67 315.32L599.58 348.63C615.48 353.93 637.69 351.2 649.17 342.54L708.33 297.96C712.7 294.66 715.05 290.81 715.05 286.96"
            className="knHair"
            stroke="#5584be"
            strokeWidth="1.4"
          />
          <g transform="matrix(0.9 0.3 0.65 -0.49 600 146)">
            <rect x="-87.5" y="-77.5" width="175" height="155" rx="32" fill="url(#knPaper)" />
          </g>
          <path
            d="M484.95 289.04C484.95 294.93 490.43 300.24 499.67 303.32L599.58 336.63C615.48 341.93 637.69 339.2 649.17 330.54L708.33 285.96C712.7 282.66 715.05 278.81 715.05 274.96"
            className="knDetail"
            stroke="#3a649b"
            strokeWidth="1.85"
          />
          <g transform="matrix(0.9 0.3 0.65 -0.49 600 146)">
            <g transform="translate(0 -24)">
              <rect
                x="-39"
                y="-16"
                width="78"
                height="32"
                rx="16"
                fill="#e2eeff"
                className="knHair"
                stroke="#5584be"
                strokeWidth="1.4"
              />
              <rect x="-36" y="-13" width="72" height="26" rx="13" fill="#1a406c" stroke="#14365a" />
              <rect x="-32" y="-2.5" width="64" height="5" rx="2.5" fill="#9fd9ff" stroke="none" />
            </g>
            <g transform="translate(0 24)">
              <rect
                x="-39"
                y="-16"
                width="78"
                height="32"
                rx="16"
                fill="#e2eeff"
                className="knHair"
                stroke="#5584be"
                strokeWidth="1.4"
              />
              <rect x="-36" y="-13" width="72" height="26" rx="13" fill="#1a406c" stroke="#14365a" />
              <rect x="-32" y="-2.5" width="64" height="5" rx="2.5" fill="#9fd9ff" stroke="none" />
            </g>
          </g>
        </g>
        <g className="knLeaders" strokeWidth="2" stroke="#3566a8">
          <path d="M200 421V499M600 374V499" strokeDasharray="5 6" />
          <circle cx="200" cy="421" r="6.3" stroke="white" fill="#246bdd" />
          <circle cx="600" cy="374" r="6.3" stroke="white" fill="#246bdd" />
          <path d="M189 499H211M589 499H611" />
        </g>
      </svg>
      <figcaption>
        <span>보조배터리</span>
        <span>충전기</span>
      </figcaption>
    </figure>
  );
}
