/**
 * Services API - Abayili Holdings
 * Avec support de navigation mensuelle
 */

import axios from 'axios';
import { getAuth } from 'firebase/auth';

// S'assurer que l'URL se termine par /api
const getApiUrl = () => {
  const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';
  // Si l'URL ne se termine pas par /api, l'ajouter
  if (!baseUrl.endsWith('/api')) {
    return `${baseUrl}/api`;
  }
  return baseUrl;
};

const API_BASE_URL = getApiUrl();

// Copie de secours sur AWS Lambda (2026-12-27, Render suspendu pour quota gratuit) :
// même code, mêmes données (Firebase). Si Render ne répond pas sous 12s ou renvoie
// 502/503/504, l'app passe sur AWS et y reste 10 min avant de réessayer Render.
const FALLBACK_API_URL = (import.meta.env.VITE_API_FALLBACK_URL
  || 'https://di2nshpr5d2l22d4cofjc7fzee0juhrg.lambda-url.eu-central-1.on.aws').replace(/\/+$/, '').replace(/(\/api)?$/, '/api');
const SECOURS_KEY = 'abayili_api_secours_jusqua';
const PRIMARY_TIMEOUT_MS = 12000;
const enSecours = () => Number(localStorage.getItem(SECOURS_KEY) || 0) > Date.now();

// Instance Axios avec intercepteur pour le token
const api = axios.create({
  baseURL: API_BASE_URL,
  // 45s : marge pour le réveil à froid du serveur de secours. Sur Render, la
  // requête est coupée plus tôt (PRIMARY_TIMEOUT_MS) pour basculer sur AWS.
  timeout: 45000,
});

api.interceptors.request.use((config) => {
  if (config.__surSecours || (FALLBACK_API_URL !== API_BASE_URL && enSecours())) {
    config.baseURL = FALLBACK_API_URL;
    config.__surSecours = true;
  } else if (FALLBACK_API_URL !== API_BASE_URL) {
    config.timeout = PRIMARY_TIMEOUT_MS;
  }
  return config;
});

// Intercepteur pour ajouter le token JWT
api.interceptors.request.use(async (config) => {
  const auth = getAuth();
  const user = auth.currentUser;
  
  if (user) {
    try {
      const token = await user.getIdToken();
      config.headers.Authorization = `Bearer ${token}`;
    } catch (error) {
      console.error('Erreur récupération token:', error);
    }
  }
  
  return config;
});

// Intercepteur pour gérer les erreurs, avec nouvelle tentative automatique.
//
// Ancien comportement : rechargement forcé (window.location.href='/login') sur
// TOUTE réponse 401. Ça provoquait une boucle infinie ("la page de login
// clignote sans arrêt") quand la session Firebase restait valide. Ce
// rechargement forcé a été retiré, remplacé par une nouvelle tentative
// explicite - MAIS 401 est volontairement exclu de la liste : diagnostiqué
// le 2026-09-17, un 401 sur ce backend peut aussi venir d'un quota Firestore
// épuisé (RESOURCE_EXHAUSTED), auquel cas réessayer ne fait qu'aggraver
// l'épuisement du quota sans jamais réussir. Seules les pannes réseau/
// serveur réellement transitoires (timeout, 502/503/504) sont réessayées.
// MAX_RETRIES/RETRY_DELAY_MS : budget total ~56s (délais 2,4,6,8,10,12,14s) pour
// couvrir le réveil à froid du backend Render gratuit (30-50s, voir commentaire du
// timeout ci-dessus) - avec l'ancien budget de 4,5s (2 tentatives), une requête qui
// tombait pile pendant ce réveil abandonnait bien avant que le serveur ne réponde
// (ex: bandeau "Profil non chargé (ERR_NETWORK)" au démarrage de l'app).
const RETRYABLE_STATUSES = [502, 503, 504];
const MAX_RETRIES = 7;
const RETRY_DELAY_MS = 2000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

api.interceptors.response.use(
  (response) => {
    // Toute écriture réussie invalide le cache de lecture (voir plus bas) -
    // simple et sûr : jamais plus de quelques dizaines de secondes de
    // décalage entre une modification et son reflet ailleurs dans l'app.
    if (response.config?.method && response.config.method !== 'get') {
      readCache.clear();
    }
    return response;
  },
  async (error) => {
    const config = error.config;
    const status = error.response?.status;
    const isRetryable = !status /* timeout / erreur réseau */ || RETRYABLE_STATUSES.includes(status);

    // Render ne répond pas : bascule immédiate sur la copie AWS.
    if (config && isRetryable && !config.__surSecours && FALLBACK_API_URL !== API_BASE_URL) {
      console.warn(`Serveur principal indisponible (${status || 'timeout/réseau'}) : bascule sur le serveur de secours`);
      localStorage.setItem(SECOURS_KEY, String(Date.now() + 10 * 60 * 1000));
      config.__surSecours = true;
      config.baseURL = FALLBACK_API_URL;
      config.timeout = 45000;
      return api(config);
    }

    if (config && isRetryable) {
      config.__retryCount = (config.__retryCount || 0) + 1;
      if (config.__retryCount <= MAX_RETRIES) {
        console.warn(`Nouvelle tentative ${config.__retryCount}/${MAX_RETRIES} pour ${config.url} (${status || 'timeout/réseau'})`);
        await wait(RETRY_DELAY_MS * config.__retryCount);
        return api(config);
      }
    }

    if (status === 401) {
      console.error('Requête non autorisée (401) après nouvelles tentatives:', config?.url);
    }
    return Promise.reject(error);
  }
);

// Cache mémoire léger côté frontend - la navigation entre pages (changer de
// société, revenir sur un onglet déjà visité) remonte/démonte les
// composants à chaque fois, donc chaque visite relançait un aller-retour
// réseau complet même pour une donnée déjà vue quelques secondes plus tôt.
// Fenêtre courte (45s, cohérente avec le cache côté serveur déjà en place
// sur /transactions) : assez pour rendre les transitions fluides, assez
// court pour qu'une donnée ne reste jamais visiblement périmée. Vidé
// entièrement à chaque écriture réussie (voir l'intercepteur ci-dessus).
const readCache = new Map(); // url -> { response, expiresAt }
const READ_CACHE_TTL_MS = 45_000;

function cachedGet(url) {
  const cached = readCache.get(url);
  if (cached && Date.now() < cached.expiresAt) {
    return Promise.resolve(cached.response);
  }
  return api.get(url).then(response => {
    readCache.set(url, { response, expiresAt: Date.now() + READ_CACHE_TTL_MS });
    return response;
  });
}

// ==================== TRANSACTIONS API ====================
export const TransactionAPI = {
  /**
   * Récupérer toutes les transactions d'une entreprise
   * @param {string} companyId - ID de l'entreprise
   * @param {Object} filters - Filtres optionnels
   * @param {string} filters.month - Mois au format YYYY-MM
   * @param {string} filters.type - Type de transaction (revenue/expense)
   * @param {string} filters.status - Statut de la transaction
   */
  getAll: (companyId, filters = {}) => {
    const params = new URLSearchParams();
    if (filters.month) params.append('month', filters.month);
    if (filters.type) params.append('type', filters.type);
    if (filters.status) params.append('status', filters.status);
    if (filters.startDate) params.append('startDate', filters.startDate);
    if (filters.endDate) params.append('endDate', filters.endDate);
    
    const queryString = params.toString();
    return cachedGet(`/transactions/${companyId}${queryString ? `?${queryString}` : ''}`);
  },
  
  /**
   * Récupérer tous les mois avec transactions
   * @param {string} companyId - ID de l'entreprise
   */
  getAllMonths: (companyId) => cachedGet(`/transactions/${companyId}/all-months`),
  
  /**
   * Créer une nouvelle transaction
   * @param {Object} data - Données de la transaction
   */
  create: (data) => api.post('/transactions', data),
  
  /**
   * Mettre à jour le statut d'une transaction
   * @param {string} id - ID de la transaction
   * @param {string} status - Nouveau statut (validated/rejected)
   */
  updateStatus: (id, status) => api.put(`/transactions/${id}/status`, { status }),
  
  /**
   * Mettre à jour une transaction
   * @param {string} id - ID de la transaction
   * @param {Object} data - Données à mettre à jour
   */
  update: (id, data) => api.put(`/transactions/${id}`, data),
  
  /**
   * Supprimer une transaction
   * @param {string} id - ID de la transaction
   */
  delete: (id) => api.delete(`/transactions/${id}`),
};

// ==================== BUDGETS API ====================
export const BudgetAPI = {
  /**
   * Récupérer tous les budgets d'une entreprise pour un mois donné
   * @param {string} companyId - ID de l'entreprise
   * @param {string} month - Mois au format YYYY-MM (optionnel, défaut: mois courant)
   */
  getAll: (companyId, month = null) => {
    const params = month ? `?month=${month}` : '';
    return cachedGet(`/budgets/${companyId}${params}`);
  },
  
  /**
   * Récupérer tous les mois avec budgets
   * @param {string} companyId - ID de l'entreprise
   */
  getAllMonths: (companyId) => cachedGet(`/budgets/${companyId}/all-months`),
  
  /**
   * Vérifier les alertes de budget
   * @param {string} companyId - ID de l'entreprise
   * @param {Object} params - Paramètres de vérification
   */
  checkAlert: (companyId, params) => {
    const queryParams = new URLSearchParams(params).toString();
    return cachedGet(`/budgets/${companyId}/check?${queryParams}`);
  },
  
  /**
   * Créer un nouveau budget
   * @param {Object} data - Données du budget (inclure month pour spécifier le mois)
   */
  create: (data) => api.post('/budgets', data),
  
  /**
   * Renouveler les budgets d'un mois vers un autre
   * @param {string} companyId - ID de l'entreprise
   * @param {string} sourceMonth - Mois source au format YYYY-MM
   * @param {string} targetMonth - Mois cible au format YYYY-MM
   */
  renew: (companyId, sourceMonth, targetMonth) => 
    api.post(`/budgets/${companyId}/renew`, { sourceMonth, targetMonth }),
  
  /**
   * Mettre à jour un budget
   * @param {string} id - ID du budget
   * @param {Object} data - Données à mettre à jour
   */
  update: (id, data) => api.put(`/budgets/${id}`, data),
  
  /**
   * Supprimer un budget
   * @param {string} id - ID du budget
   */
  delete: (id) => api.delete(`/budgets/${id}`),
};

// ==================== OBJECTIVES API ====================
export const ObjectiveAPI = {
  /**
   * Récupérer tous les objectifs d'une entreprise
   * @param {string} companyId - ID de l'entreprise
   */
  getAll: (companyId) => cachedGet(`/objectives/${companyId}`),
  
  /**
   * Récupérer un objectif par ID
   * @param {string} companyId - ID de l'entreprise
   * @param {string} id - ID de l'objectif
   */
  getOne: (companyId, id) => cachedGet(`/objectives/${companyId}/${id}`),
  
  /**
   * Créer un nouvel objectif
   * @param {Object} data - Données de l'objectif
   */
  create: (data) => api.post('/objectives', data),
  
  /**
   * Mettre à jour un objectif
   * @param {string} id - ID de l'objectif
   * @param {Object} data - Données à mettre à jour
   */
  update: (id, data) => api.put(`/objectives/${id}`, data),
  
  /**
   * Supprimer un objectif
   * @param {string} id - ID de l'objectif
   */
  delete: (id) => api.delete(`/objectives/${id}`),
  
  /**
   * Ajouter une étape à un objectif
   * @param {string} objectiveId - ID de l'objectif
   * @param {Object} data - Données de l'étape
   */
  addStep: (objectiveId, data) => api.post(`/objectives/${objectiveId}/steps`, data),
  
  /**
   * Mettre à jour une étape
   * @param {string} objectiveId - ID de l'objectif
   * @param {string} stepId - ID de l'étape
   * @param {Object} data - Données à mettre à jour
   */
  updateStep: (objectiveId, stepId, data) => 
    api.put(`/objectives/${objectiveId}/steps/${stepId}`, data),
  
  /**
   * Mettre à jour le statut d'une étape
   * @param {string} objectiveId - ID de l'objectif
   * @param {string} stepId - ID de l'étape
   * @param {string} status - Nouveau statut
   */
  updateStepStatus: (objectiveId, stepId, status) => 
    api.put(`/objectives/${objectiveId}/steps/${stepId}/status`, { status }),
  
  /**
   * Ajouter un compte-rendu à une étape
   * @param {string} objectiveId - ID de l'objectif
   * @param {string} stepId - ID de l'étape
   * @param {Object} data - Données du compte-rendu
   */
  addReport: (objectiveId, stepId, data) => 
    api.post(`/objectives/${objectiveId}/steps/${stepId}/report`, data),
  
  /**
   * Supprimer une étape
   * @param {string} objectiveId - ID de l'objectif
   * @param {string} stepId - ID de l'étape
   */
  deleteStep: (objectiveId, stepId) => 
    api.delete(`/objectives/${objectiveId}/steps/${stepId}`),
};

// ==================== ANALYTICS API ====================
export const AnalyticsAPI = {
  /**
   * Récupérer les métriques financières
   * @param {string} companyId - ID de l'entreprise
   * @param {string} month - Mois au format YYYY-MM (optionnel)
   * @param {string} period - Période (month/quarter/year)
   */
  getMetrics: (companyId, month = null, period = 'month') => {
    const params = new URLSearchParams();
    if (month) params.append('month', month);
    params.append('period', period);
    return cachedGet(`/analytics/${companyId}/metrics?${params.toString()}`);
  },
  
  /**
   * Récupérer les données pour le graphique
   * @param {string} companyId - ID de l'entreprise
   * @param {number} year - Année
   */
  getChartData: (companyId, year = new Date().getFullYear()) => 
    cachedGet(`/analytics/${companyId}/chart?year=${year}`),
  
  /**
   * Récupérer le résumé mensuel
   * @param {string} companyId - ID de l'entreprise
   * @param {number} year - Année
   */
  getMonthlySummary: (companyId, year = new Date().getFullYear()) =>
    cachedGet(`/analytics/${companyId}/monthly-summary?year=${year}`),

  /**
   * Récupérer le chiffre de trésorerie de référence (source externe, Excel/Drive)
   * pour réconciliation avec les transactions de l'app. Retourne null si non renseigné.
   * @param {string} companyId - ID de l'entreprise
   */
  getReferenceCash: (companyId) => cachedGet(`/analytics/${companyId}/reference`),
};

// ==================== PIONEX API ====================
export const PionexAPI = {
  /**
   * Etat live du bot de trading en grille (Réseau Cryptos - Trading) :
   * PnL recalculé dynamiquement à partir du prix BTC actuel.
   */
  getGridBotStatus: () => cachedGet('/pionex/grid-bot/status'),
};

// ==================== BINANCE API ====================
export const BinanceAPI = {
  /**
   * Solde spot Binance en direct (Réseau Cryptos - Actifs), converti en $/FCFA
   */
  getStatus: () => cachedGet('/binance/status'),
  /**
   * Position(s) futures ouvertes (jambe courte du cash-and-carry trimestriel)
   */
  getCarryStatus: () => cachedGet('/binance/carry-status'),
};

// ==================== WALLET (METAMASK) API ====================
export const WalletAPI = {
  /**
   * Solde ETH natif du wallet MetaMask en direct (Réseau Cryptos - Actifs)
   */
  getStatus: () => cachedGet('/wallet/status'),
};

// ==================== VALUATIONS API ====================
export const ValuationAPI = {
  /**
   * Relevés de valeur manuels (placements sans API, ex: FCP via Jamo/NSIA)
   */
  getAll: (companyId) => cachedGet(`/valuations/${companyId}`),
  create: (data) => api.post('/valuations', data),
  delete: (id) => api.delete(`/valuations/${id}`),
};

// ==================== USERS API ====================
export const UserAPI = {
  /**
   * Récupérer tous les utilisateurs
   */
  getAll: () => cachedGet('/users'),
  
  /**
   * Récupérer un utilisateur par UID
   * @param {string} uid - UID de l'utilisateur
   */
  getOne: (uid) => cachedGet(`/users/${uid}`),
  
  /**
   * Créer un nouvel utilisateur
   * @param {Object} data - Données de l'utilisateur
   */
  create: (data) => api.post('/users', data),
  
  /**
   * Mettre à jour le rôle d'un utilisateur
   * @param {string} uid - UID de l'utilisateur
   * @param {Object} data - Données à mettre à jour (role, companies)
   */
  updateRole: (uid, data) => api.put(`/users/${uid}/role`, data),
};

export default api;
