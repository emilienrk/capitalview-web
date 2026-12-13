import { createRouter, createWebHistory, type RouteLocationGeneric, type RouteMeta } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useSettingsStore } from '@/stores/settings'
import { pinAppearance, releaseAppearance } from '@/theme/appearance'

import Landing from '@/pages/Landing.vue'
import Login from '@/pages/Login.vue'

const Dashboard = () => import('@/pages/Dashboard.vue')
const Stock = () => import('@/pages/Stock.vue')
const Placements = () => import('@/pages/Placements.vue')
const Cashflow = () => import('@/pages/Cashflow.vue')
const BankSection = () => import('@/pages/BankSection.vue')
const Bank = () => import('@/pages/Bank.vue')
const BankTransactions = () => import('@/pages/BankTransactions.vue')
const BankReview = () => import('@/pages/BankReview.vue')
const BankRecurring = () => import('@/pages/BankRecurring.vue')
const BankRules = () => import('@/pages/BankRules.vue')
const AssetSection = () => import('@/pages/AssetSection.vue')
const Wealth = () => import('@/pages/Asset.vue')
const AssetLedger = () => import('@/pages/AssetLedger.vue')
const Crypto = () => import('@/pages/Crypto.vue')
const Settings = () => import('@/pages/Settings.vue')
const Register = () => import('@/pages/Register.vue')
const Recover = () => import('@/pages/Recover.vue')
const LegalNotice = () => import('@/pages/LegalNotice.vue')
const Privacy = () => import('@/pages/Privacy.vue')
const Community = () => import('@/pages/Community.vue')
const Analysis = () => import('@/pages/Analysis.vue')
const NotFound = () => import('@/pages/NotFound.vue')

const routes = [
  {
    path: '/',
    name: 'landing',
    component: Landing,
    meta: { requiresAuth: false, layout: 'blank' },
  },
  {
    path: '/landing',
    redirect: '/',
  },
  {
    path: '/dashboard',
    name: 'dashboard',
    component: Dashboard,
    meta: { requiresAuth: true },
  },
  {
    path: '/login',
    name: 'login',
    component: Login,
    meta: { requiresAuth: false, layout: 'blank' },
  },
  {
    path: '/register',
    name: 'register',
    component: Register,
    meta: { requiresAuth: false, layout: 'blank' },
  },
  {
    path: '/recover',
    name: 'recover',
    component: Recover,
    meta: { requiresAuth: false, layout: 'blank' },
  },
  {
    path: '/mentions-legales',
    name: 'legal-notice',
    component: LegalNotice,
    meta: { requiresAuth: false, layout: 'blank', legal: true },
  },
  {
    path: '/confidentialite',
    name: 'privacy',
    component: Privacy,
    meta: { requiresAuth: false, layout: 'blank', legal: true },
  },
  {
    // One shell for the Banque section's tabs: its header and actions stay put
    // while the tab content under them changes.
    path: '/bank',
    component: BankSection,
    meta: { requiresAuth: true },
    children: [
      { path: '', name: 'bank', component: Bank },
      { path: 'review', name: 'bank-review', component: BankReview },
      { path: 'transactions', name: 'bank-transactions', component: BankTransactions },
      { path: 'recurring', name: 'bank-recurring', component: BankRecurring },
      { path: 'rules', name: 'bank-rules', component: BankRules },
    ],
  },
  {
    path: '/cashflow',
    name: 'cashflow',
    component: Cashflow,
    meta: { requiresAuth: true },
  },
  {
    path: '/stock',
    name: 'stock',
    component: Stock,
    meta: { requiresAuth: true },
  },
  {
    path: '/placements',
    name: 'placements',
    component: Placements,
    meta: { requiresAuth: true },
  },

  {
    path: '/wealth',
    component: AssetSection,
    meta: { requiresAuth: true },
    children: [
      { path: '', name: 'wealth', component: Wealth },
      { path: 'history', name: 'wealth-history', component: AssetLedger },
    ],
  },
  {
    path: '/crypto',
    name: 'crypto',
    component: Crypto,
    meta: { requiresAuth: true },
  },
  {
    path: '/analyse',
    name: 'analysis',
    // Opt-in while in beta: switched off, the page sends the user to the
    // switch rather than computing an analysis they did not ask for.
    beforeEnter: async () => {
      const settings = useSettingsStore()
      if (!settings.settings) await settings.fetchSettings()
      return settings.settings?.analysis_module_enabled ? true : { name: 'settings', query: { tab: 'modules' } }
    },
    component: Analysis,
    meta: { requiresAuth: true },
  },
  {
    path: '/settings',
    name: 'settings',
    // The sorting rules lived here until they got their own tab in Banque.
    beforeEnter: (to: RouteLocationGeneric) => (to.hash === '#regles-de-tri' ? { name: 'bank-rules' } : true),
    component: Settings,
    meta: { requiresAuth: true },
  },
  {
    // Where the bank sends the user back: the redirect URL declared in the
    // Enable Banking portal cannot carry a query string, so the path is fixed
    // and only the API's own `?bank_session=` rides along here.
    path: '/settings/banking',
    redirect: (to: RouteLocationGeneric) => ({ name: 'settings', query: { ...to.query, tab: 'banque' } }),
  },
  {
    path: '/community',
    name: 'community',
    component: Community,
    meta: { requiresAuth: true },
  },
  {
    // Last: anything no route above claims. Public only to a signed-out
    // visitor: a signed-in user sees it in the app's frame and look.
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: NotFound,
    meta: { layout: 'auto' },
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  // Without this, a new page opens at the previous page's scroll offset.
  scrollBehavior(to, from, savedPosition) {
    // Instant on arrival: public pages glide only between anchors of the same page.
    if (savedPosition) return { ...savedPosition, behavior: 'instant' }
    if (to.hash) return { el: to.hash, behavior: to.path === from.path ? 'smooth' : 'instant' }
    if (to.path !== from.path) return { top: 0, behavior: 'instant' }
  },
})

router.beforeEach(async (to, from) => {
  const auth = useAuthStore()

  if (!auth.isInitialized) {
    await auth.checkAuth()
  }

  if (to.name === 'landing' && auth.isAuthenticated) {
    return { name: 'dashboard' }
  }

  if (to.meta.requiresAuth && !auth.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  if ((to.name === 'login' || to.name === 'register' || to.name === 'recover') && auth.isAuthenticated) {
    return { name: 'dashboard' }
  }

  // Entering the app from a sign-in, sign-up or recovery page: load the
  // account's settings first, so the app opens in its look rather than in
  // the cached one, which may be none (a new device) or another account's.
  if (to.meta.requiresAuth && from.meta.requiresAuth === false && auth.isAuthenticated) {
    const settings = useSettingsStore()
    if (!settings.settings) await settings.fetchSettings()
  }
})

function isPublic(meta: RouteMeta): boolean {
  return meta.requiresAuth === false || (meta.layout === 'auto' && !useAuthStore().isAuthenticated)
}

/** Logged-out pages are reading pages: they keep pinch-zoom, which the app blocks. */
export function isPublicRoute(): boolean {
  return isPublic(router.currentRoute.value.meta)
}

const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
const appViewport = viewport?.content ?? ''
const publicViewport = appViewport.replace(/,\s*(maximum-scale|user-scalable)=[^,]*/g, '')

// Logged-out pages share one fixed look, so the landing and the sign-up form
// match and never inherit a previous user's style (see pinAppearance).
router.afterEach((to) => {
  const opensPublic = isPublic(to.meta)
  if (viewport) viewport.content = opensPublic ? publicViewport : appViewport
  if (opensPublic) pinAppearance('editorial', 'prune')
  else releaseAppearance()
})

export default router
