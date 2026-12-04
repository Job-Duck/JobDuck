import dashboardApp from './public/app.js' with { type: 'text' }
import dashboardIndex from './public/index.html' with { type: 'text' }
import dashboardStyle from './public/style.css' with { type: 'text' }
import dashboardFaviconSvg from './public/favicon.svg' with { type: 'text' }
import dashboardLogo from './public/logo.svg' with { type: 'text' }
import dashboardManifest from './public/site.webmanifest' with { type: 'text' }
import appleTouchIcon from './public/apple-touch-icon.png' with { type: 'file' }
import faviconIco from './public/favicon.ico' with { type: 'file' }
import icon192 from './public/icon-192.png' with { type: 'file' }
import icon512 from './public/icon-512.png' with { type: 'file' }
import fontCyrillic from './public/geist-cyrillic-wght-normal.woff2' with { type: 'file' }
import fontCyrillicExt from './public/geist-cyrillic-ext-wght-normal.woff2' with { type: 'file' }
import fontLatin from './public/geist-latin-wght-normal.woff2' with { type: 'file' }
import fontLatinExt from './public/geist-latin-ext-wght-normal.woff2' with { type: 'file' }
import fontVietnamese from './public/geist-vietnamese-wght-normal.woff2' with { type: 'file' }

export const DASHBOARD: Record<string, string> = {
  'app.js': dashboardApp,
  'favicon.svg': dashboardFaviconSvg,
  'index.html': dashboardIndex as unknown as string,
  'logo.svg': dashboardLogo,
  'site.webmanifest': dashboardManifest,
  'style.css': dashboardStyle,
}

export const DASHBOARD_FILES: Record<string, string> = {
  'apple-touch-icon.png': appleTouchIcon,
  'favicon.ico': faviconIco,
  'geist-cyrillic-ext-wght-normal.woff2': fontCyrillicExt,
  'geist-cyrillic-wght-normal.woff2': fontCyrillic,
  'geist-latin-ext-wght-normal.woff2': fontLatinExt,
  'geist-latin-wght-normal.woff2': fontLatin,
  'geist-vietnamese-wght-normal.woff2': fontVietnamese,
  'icon-192.png': icon192,
  'icon-512.png': icon512,
}
