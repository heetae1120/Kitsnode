import {withStartTiming} from './autobid-start-timing.mjs';
import {createAutobidProfilePreflight} from './autobid-profile-preflight.mjs';
import {createAutobidProfilePreflightHttp} from './autobid-profile-preflight-http.mjs';
import {preparationBindingKeys} from './autobid-rule-preparation-reader.mjs';
import {createSupervisionDocumentsStore,createSupervisionDocumentsHttp} from './autobid-supervision-documents.mjs';
import {createKeywordPerformanceHttp} from './autobid-keyword-performance.mjs';
import {createAutobidCrossExclusionStore} from './autobid-cross-exclusion-store.mjs';
import {createNaverCrossExclusionProvider} from './autobid-cross-exclusion-provider.mjs';
import {createAutobidCrossExclusionCohortResolver} from './autobid-cross-exclusion-cohort.mjs';
import {createAutobidCrossExclusionHttp} from './autobid-cross-exclusion-http.mjs';
import {createAutobidRankObservationStore} from './autobid-rank-observation-store.mjs';
import {createAutobidRankObservationHttp} from './autobid-rank-observation-http.mjs';
import {createRankCollectorEnvelopeVerifier} from './autobid-rank-collector-auth.mjs';
import {createAutobidCampaignBudgetStore} from './autobid-campaign-budget-store.mjs';
import {createNaverCampaignBudgetProvider} from './autobid-campaign-budget-provider.mjs';
import {createAutobidCampaignBudgetHttp} from './autobid-campaign-budget-http.mjs';
import {createAutobidIndividualBidSetup} from './autobid-individual-bid-setup.mjs';
import {isFutureAdvertisingReservation} from './autobid-profile-start-timing.mjs';
import {createAutobidSavedSettingsStart} from './autobid-saved-settings-start.mjs';
import {createAutobidProfileStart} from './autobid-profile-execution.mjs';
import {createRankCollectorSourceRegistry,isolatedRankCollectorId} from './autobid-rank-source-config.mjs';
import {createAutobidProfileExecutionHttp} from './autobid-profile-execution-http.mjs';
import {createAutobidGroupAdvertisingStore} from './autobid-group-advertising-store.mjs';
import {createNaverGroupAdvertisingProvider} from './autobid-group-advertising-provider.mjs';
import {createAutobidGroupAdvertisingHttp} from './autobid-group-advertising-http.mjs';
import {createAutobidCampaignAdvertisingStore} from './autobid-campaign-advertising-store.mjs';
import {createNaverCampaignAdvertisingProvider} from './autobid-campaign-advertising-provider.mjs';
import {createAutobidCampaignAdvertisingHttp} from './autobid-campaign-advertising-http.mjs';
import {createAutobidRegisteredProductObservation} from './autobid-registered-product-observation.mjs';
import {createAutobidExactTargetRefresh,createAutobidExactTargetRefreshHttp} from './autobid-exact-target-refresh.mjs';
import {createAutobidRegisteredProductObservationHttp} from './autobid-registered-product-observation-http.mjs';
import {createAutobidAdvertisingProfilesStore} from './autobid-advertising-profiles.mjs';
import {createAutobidAdvertisingProfilesHttp} from './autobid-advertising-profiles-http.mjs';
import {createAutobidExecutionHostHttp} from './autobid-execution-host-http.mjs';
import {createAutobidManagedConnectionStore} from './autobid-managed-connection-store.mjs';
import {createAutobidManagedConnectionHttp} from './autobid-managed-connection-http.mjs';
import {createAutobidOperatorAccountDiscovery} from './autobid-operator-account-discovery.mjs';
import {createAutobidRulePreparationStore} from './autobid-rule-preparation-store.mjs';
import {createAutobidRulePreparationHttp} from './autobid-rule-preparation-http.mjs';
import {createAutobidRulePreparationReader} from './autobid-rule-preparation-reader.mjs';
import {createAutobidExecutionControlStore} from './autobid-execution-control-store.mjs';
import {createAutobidExecutionControlHttp} from './autobid-execution-control-http.mjs';
import {createActiveSessionVerifier} from '../../supabase/functions/kitsnode-ad-api/src/invite-active-session.mjs';
import {createAutobidAdminPostgresStore} from './autobid-admin-postgres-store.mjs';
import {createAutobidAdminService} from './autobid-admin-service.mjs';
import {createAdvertiserRequestHttp} from './advertiser-request-http.mjs';
import {createAutobidProductDraftHttp} from './autobid-product-draft-http.mjs';
import {readStrictRequestJson} from './advertiser-request-json.mjs';
import {createAutobidPerformanceHttp} from './autobid-performance-http.mjs';
import {createBoundPerformanceReaderFactory} from './autobid-performance-reader-factory.mjs';
import {createAutobidPerformanceHistoryStore} from './autobid-performance-history-store.mjs';
import {createAutobidPeriodicCollection} from './autobid-periodic-collection.mjs';
import {createAutobidPeriodicCollectionHttp} from './autobid-periodic-collection-http.mjs';
import {createAutobidPerformanceCollectionService} from './autobid-performance-collection.mjs';
import {createAutobidDelegatedNaverCatalog} from './autobid-delegated-naver-catalog.mjs';
import {createAutobidDailyBudgetStore} from './autobid-daily-budget-store.mjs';
import {createBoundDailySpendReaderFactory} from './autobid-daily-spend-reader.mjs';
import {createAutobidDailyBudgetMonitor} from './autobid-daily-budget-monitor.mjs';
import {createAutobidDailyBudgetHttp} from './autobid-daily-budget-http.mjs';
import {createAutobidPerformanceTargetPreparer} from './autobid-performance-target-refresh.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x);
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));

/** Concrete persistent service. No listener, keys, migration or execution host
 * is started implicitly. The pool and Auth client stay in the server process.
 * Every HTTP request owns its session context; concurrent calls cannot replace
 * the actor used to resolve a catalog binding. */
export function createAutobidPersistentAdminService({enabled=false,pool,authClient,origin,
  trustedAdminActorId,getOperatorCredentials,fetcher,now=Date.now,performanceReportsEnabled=false,performanceCache,performanceHistoryEnabled=false,performanceCollectionEnabled=false,dailyBudgetEnabled=false,executionControlEnabled=false,rulePreparationEnabled=false,advertisingProfilesEnabled=false,campaignBudgetEnabled=false,campaignBudgetWriteEnabled=false,crossExclusionsEnabled=false,crossExclusionsWriteEnabled=false,rankObservationsEnabled=false,observedRankExecutionEnabled=false,groupAdvertisingEnabled=false,groupAdvertisingWriteEnabled=false,rankCollectorId=isolatedRankCollectorId,getRankCollectorSecret=async()=>null,getExecutionHostStatus=()=>({enabled:false,state:'disabled'})}={}) {
  if(enabled!==true)return async()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
  if(typeof advertisingProfilesEnabled!=='boolean'||typeof rulePreparationEnabled!=='boolean'||rulePreparationEnabled&&!executionControlEnabled||typeof executionControlEnabled!=='boolean'||executionControlEnabled&&!dailyBudgetEnabled||typeof dailyBudgetEnabled!=='boolean'||dailyBudgetEnabled&&!performanceCollectionEnabled||typeof performanceCollectionEnabled!=='boolean'||performanceCollectionEnabled&&!performanceHistoryEnabled||typeof performanceReportsEnabled!=='boolean'||typeof performanceHistoryEnabled!=='boolean'||performanceHistoryEnabled&&!performanceReportsEnabled||!uuid(trustedAdminActorId)||typeof pool?.query!=='function'||typeof authClient?.auth?.getUser!=='function'
    ||![getOperatorCredentials,fetcher,now,getExecutionHostStatus].every(x=>typeof x==='function'))throw TypeError('invalid_configuration');
  const store=createAutobidAdminPostgresStore({enabled:true,pool,trustedAdminActorId,allowReadOnlyDraftEditing:true});
  const active=createActiveSessionVerifier({authClient,now,isActive:async({userId,sessionId})=>
    (await pool.query('SELECT kitsnode_autobid_admin.session_active($1,$2,NULL) AS active',[userId,sessionId])).rows[0]?.active===true});
  const verifySession=async token=>{
    const value=await active(token);if(!value||value.id.toLowerCase()!==trustedAdminActorId.toLowerCase())return null;
    const payload=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
    const expiresAtMs=payload.exp*1000,checkedAt=now();
    if(!Number.isSafeInteger(expiresAtMs)||!Number.isSafeInteger(checkedAt)||checkedAt<0||checkedAt>=expiresAtMs)return null;
    const authority=await store.administratorState({actorId:value.id,sessionId:value.sessionId});
    const finalTime=now();
    if(authority?.active!==true||!Number.isSafeInteger(finalTime)||finalTime<checkedAt||finalTime>=expiresAtMs)return null;
    return {...value,expiresAtMs,generation:authority.generation};
  };
  const verifyOperator=async id=>id.toLowerCase()===trustedAdminActorId.toLowerCase();
  const dependencies={enabled:true,origin,verifySession,verifyOperator,allowRequest:store.allowRequest};
  const supervisionDocuments=createSupervisionDocumentsHttp({...dependencies,store:createSupervisionDocumentsStore({pool,trustedAdminActorId})});
  // Registered bid reporting has the same delegated READ scope as the catalog.
  // Resolve the server-owned target and prove its exact hierarchy afresh; do
  // not make a report depend on catalog proof registration or write readiness.
  const productObservation=createAutobidRegisteredProductObservation({enabled:true,resolveTarget:input=>store.resolveBudgetTarget(input),getOperatorCredentials,fetcher,now});
  const productObservationHttp=createAutobidRegisteredProductObservationHttp({...dependencies,observer:productObservation,now});
  if(typeof campaignBudgetEnabled!=='boolean'||typeof campaignBudgetWriteEnabled!=='boolean'||campaignBudgetWriteEnabled&&!campaignBudgetEnabled)throw TypeError('invalid_configuration');
  const campaignBudgetStore=createAutobidCampaignBudgetStore({enabled:campaignBudgetEnabled,pool,trustedAdminActorId,now});
  const campaignBudgetProvider=createNaverCampaignBudgetProvider({enabled:campaignBudgetEnabled,writeEnabled:campaignBudgetWriteEnabled,getOperatorCredentials,fetcher,now,resolveBinding:campaignBudgetStore.resolveBinding,journal:campaignBudgetStore.journal});
  const campaignBudgetHttp=createAutobidCampaignBudgetHttp({...dependencies,enabled:campaignBudgetEnabled,provider:campaignBudgetProvider,now});
  if(typeof groupAdvertisingEnabled!=='boolean'||typeof groupAdvertisingWriteEnabled!=='boolean'||groupAdvertisingWriteEnabled&&!groupAdvertisingEnabled)throw TypeError('invalid_configuration');
  const groupAdvertisingStore=createAutobidGroupAdvertisingStore({enabled:groupAdvertisingEnabled,pool,trustedAdminActorId,now});
  const groupAdvertisingProvider=createNaverGroupAdvertisingProvider({enabled:groupAdvertisingEnabled,writeEnabled:groupAdvertisingWriteEnabled,resolveBinding:groupAdvertisingStore.resolveBinding,journal:groupAdvertisingStore.journal,getOperatorCredentials,fetcher,now});
  // Both explicit advertising switches use the existing lifecycle permission.
  // Campaign changes have their own durable journal and campaign-wide fence.
  const campaignAdvertisingStore=createAutobidCampaignAdvertisingStore({enabled:groupAdvertisingEnabled,pool,trustedAdminActorId,now});
  const campaignAdvertisingProvider=createNaverCampaignAdvertisingProvider({enabled:groupAdvertisingEnabled,writeEnabled:groupAdvertisingWriteEnabled,resolveBinding:campaignAdvertisingStore.resolveBinding,journal:campaignAdvertisingStore.journal,getOperatorCredentials,fetcher,now});
  const campaignAdvertisingHttp=createAutobidCampaignAdvertisingHttp({...dependencies,enabled:groupAdvertisingEnabled,provider:campaignAdvertisingProvider,now});
  if(typeof crossExclusionsEnabled!=='boolean'||typeof crossExclusionsWriteEnabled!=='boolean'||crossExclusionsWriteEnabled&&!crossExclusionsEnabled||crossExclusionsEnabled&&!advertisingProfilesEnabled||typeof rankObservationsEnabled!=='boolean'||typeof getRankCollectorSecret!=='function'||rankObservationsEnabled&&!advertisingProfilesEnabled)throw TypeError('invalid_configuration');
  let crossProvider,crossStore;
  const cohort=createAutobidCrossExclusionCohortResolver({enabled:crossExclusionsEnabled,resolveBinding:(...args)=>crossStore.resolveBinding(...args),getOperatorCredentials,fetcher,now});
  crossStore=createAutobidCrossExclusionStore({enabled:crossExclusionsEnabled,pool,trustedAdminActorId,readGroup:(...args)=>crossProvider.readGroup(...args),resolveCohort:cohort,now});
  crossProvider=createNaverCrossExclusionProvider({enabled:crossExclusionsEnabled,writeEnabled:crossExclusionsWriteEnabled,resolveBinding:crossStore.resolveBinding,resolvePlan:crossStore.resolvePlan,journal:crossStore.journal,getOperatorCredentials,fetcher,now});
  const crossHttp=withStartTiming(createAutobidCrossExclusionHttp({...dependencies,enabled:crossExclusionsEnabled,store:crossStore,provider:crossProvider,now}));
  const rankCollectorRegistry=createRankCollectorSourceRegistry({collectorId:rankCollectorId,getCollectorSecret:getRankCollectorSecret});
  const verifyCollectorEnvelope=createRankCollectorEnvelopeVerifier({getCollectorSecret:rankCollectorRegistry.getSecret,now});
  if(typeof observedRankExecutionEnabled!=='boolean'||observedRankExecutionEnabled&&!(advertisingProfilesEnabled&&rankObservationsEnabled&&crossExclusionsEnabled&&rulePreparationEnabled&&executionControlEnabled))throw TypeError('invalid_configuration');
  const rankSourceStore=createAutobidRankObservationStore({enabled:rankObservationsEnabled,pool,trustedAdminActorId,now,isCollectorRegistered:rankCollectorRegistry.isRegistered,verifyCollectorEnvelope});
  const rankSourceHttp=createAutobidRankObservationHttp({...dependencies,enabled:rankObservationsEnabled,store:rankSourceStore});
  const managedConnections=createAutobidManagedConnectionHttp({...dependencies,now,
    store:createAutobidManagedConnectionStore({enabled:true,pool,trustedAdminActorId,now,onlineEnrollment:true}),
    discoverAccounts:createAutobidOperatorAccountDiscovery({enabled:true,getOperatorCredentials,fetcher,now})});
  const executionHost=createAutobidExecutionHostHttp({...dependencies,getStatus:getExecutionHostStatus,now});
  const requests=createAdvertiserRequestHttp({...dependencies,store:store.preferences});
  const drafts=createAutobidProductDraftHttp({...dependencies,store:store.productDrafts});
  const profilesStore=createAutobidAdvertisingProfilesStore({enabled:advertisingProfilesEnabled,pool,trustedAdminActorId});
  const profiles=createAutobidAdvertisingProfilesHttp({...dependencies,enabled:advertisingProfilesEnabled,store:profilesStore});
  const resolveTarget=input=>store.resolveReportTarget(input);
  const history=performanceHistoryEnabled?createAutobidPerformanceHistoryStore({enabled:true,pool,trustedAdminActorId}):undefined;
  const reportDependencies={...dependencies,enabled:performanceReportsEnabled,resolveTarget,
    readerForTarget:createBoundPerformanceReaderFactory({enabled:performanceReportsEnabled,resolveTarget,getOperatorCredentials,fetcher,now}),now,...(history?{history}:{})};
  const prepareReportTarget=createAutobidPerformanceTargetPreparer({resolveTarget,resolveStaleTarget:input=>store.resolveBudgetTarget(input),
    authorize:input=>store.authorize(input),resolveConnection:(binding,context)=>store.resolveConnection(binding,context),recordCatalogTargets:input=>store.recordCatalogTargets(input),
    verifySession,getOperatorCredentials,fetcher,now});
  const keywordPerformance=createKeywordPerformanceHttp({...dependencies,enabled:performanceReportsEnabled,prepareTarget:prepareReportTarget,resolveTarget,getOperatorCredentials,fetcher,now,cache:performanceCache});
  const exactTargetRefresh=createAutobidExactTargetRefresh({resolveTarget:input=>store.resolveBudgetTarget(input),resolveFreshTarget:resolveTarget,recordCatalogTargets:input=>store.recordCatalogTargets(input),getOperatorCredentials,fetcher,now});
  const exactTargetRefreshHttp=createAutobidExactTargetRefreshHttp({...dependencies,refresh:exactTargetRefresh,now});
  const groupAdvertisingHttp=createAutobidGroupAdvertisingHttp({...dependencies,enabled:groupAdvertisingEnabled,provider:groupAdvertisingProvider,prepareTarget:prepareReportTarget,now});
  const reports=createAutobidPerformanceHttp({...reportDependencies,timeoutMs:null,prepareTarget:prepareReportTarget,dailyCache:performanceCache}),verifyReport=createAutobidPerformanceHttp({...reportDependencies,mode:'verify',prepareTarget:async({actor,connectionId,productId,signal})=>{const target=await store.resolveBudgetTarget({actor,connectionId,productId});return !!target&&exactTargetRefresh({actor,connectionId,campaignId:target.campaignId,groupId:target.groupId,productId},{signal});}});
  const collection=createAutobidPerformanceCollectionService({...reportDependencies,enabled:performanceCollectionEnabled});
  const budgetStore=createAutobidDailyBudgetStore({enabled:dailyBudgetEnabled,pool,trustedAdminActorId});
  const budgetMonitor=createAutobidDailyBudgetMonitor({enabled:dailyBudgetEnabled,store:budgetStore,now,
    readerForTarget:createBoundDailySpendReaderFactory({enabled:dailyBudgetEnabled,resolveTarget,getOperatorCredentials,fetcher,now})});
  const budgetHttp=createAutobidDailyBudgetHttp({...dependencies,enabled:dailyBudgetEnabled,store:budgetStore,now,resolveTarget:input=>store.resolveBudgetTarget(input)});
  const controlStore=createAutobidExecutionControlStore({enabled:executionControlEnabled,pool,trustedAdminActorId,now});
  const preparationStore=createAutobidRulePreparationStore({enabled:rulePreparationEnabled,pool,trustedAdminActorId,now});
  const readPreparation=createAutobidRulePreparationReader({enabled:rulePreparationEnabled,getOperatorCredentials,fetcher,now});
  const savedStartOptions={drafts:store.productDrafts,authorize:input=>store.executionAuthorization(input),preparation:preparationStore,readObservation:readPreparation,control:controlStore,prepareTarget:prepareReportTarget,now,
    ensureIndividual:createAutobidIndividualBidSetup({readObservation:createAutobidRulePreparationReader({enabled:rulePreparationEnabled,getOperatorCredentials,fetcher,now,allowGroupBid:true}),journal:input=>store.groupBidSetup(input),getOperatorCredentials,fetcher,now}),
    refreshBudget:async input=>{const target=await store.resolveBudgetTarget(input);if(!target)return;await budgetMonitor.check({actor:input.actor,target,signal:input.signal,refresh:()=>prepareReportTarget(input)});}};
  const startSaved=createAutobidSavedSettingsStart(savedStartOptions);
  const rankSourceReady=async()=>{const registered=await rankCollectorRegistry.ready(),host=getExecutionHostStatus();return observedRankExecutionEnabled&&registered&&host?.enabled===true&&['idle','running'].includes(host.state);};
  const startProfileSaved=createAutobidSavedSettingsStart({...savedStartOptions,beforeStart:async input=>{
    const p=input.profileContext;if(!p||!observedRankExecutionEnabled||!await rankSourceReady())return false;
    const current=await profilesStore.call({actor:input.actor,input:{action:'read',connectionId:p.connectionId,campaignId:p.campaignId,groupId:p.groupId,productId:p.productId,profileId:p.profileId}});
    if(input.registerOnly===true&&!isFutureAdvertisingReservation(current?.item,now()))return false;
    if(current?.ok!==true||current.item?.id!==p.profileId||current.item.revision!==p.profileRevision||current.item.selected!==true)return false;
    return (await crossStore.verifyAppliedProfile({actor:input.actor,...p}))?.ok===true;
  }});
  const profileStart=createAutobidProfileStart({enabled:observedRankExecutionEnabled,profiles:profilesStore,drafts:store.productDrafts,prepareTarget:prepareReportTarget,resolveTarget:input=>store.resolveBudgetTarget(input),startSaved:startProfileSaved,control:controlStore,verifyCrossProfile:input=>crossStore.verifyAppliedProfile(input),refreshBudget:savedStartOptions.refreshBudget,rankSourceReady,now});
  const inspectionReader=createAutobidRulePreparationReader({enabled:rulePreparationEnabled,getOperatorCredentials,fetcher,now,allowGroupBid:true,readOnlyInspection:true});
  const inspectionBudgetFactory=createBoundDailySpendReaderFactory({enabled:dailyBudgetEnabled,resolveTarget:input=>store.resolveBudgetTarget(input),getOperatorCredentials,fetcher,now});
  const profilePreflight=createAutobidProfilePreflight({enabled:observedRankExecutionEnabled,profiles:profilesStore,drafts:store.productDrafts,resolveTarget:input=>store.resolveBudgetTarget(input),authorize:input=>store.executionAuthorization(input),
    readContext:async input=>{const context=await preparationStore.call({...input,action:'context'});return context?{...context,binding:Object.fromEntries(preparationBindingKeys.map(k=>[k,context[k]]))}:null;},
    readObservation:inspectionReader,readControl:input=>controlStore.control({...input,action:'status'}),rankSourceReady,now,
    readBudget:async input=>{const reader=await inspectionBudgetFactory(input.binding,{actor:input.actor,signal:input.signal});const result=await reader?.readToday({targetId:input.productId,signal:input.signal});if(result?.status!=='observed'||result.source!=='naver_searchad_daily_reported'||result.binding?.customerId!==input.binding.customerId||result.binding?.targetId!==input.productId||result.binding?.date!==new Date(now()+32400000).toISOString().slice(0,10)||result.currency!=='KRW'||result.vatIncluded!==true||result.basis!=='reported_cumulative'||result.coverage!=='unverified')return null;return {ok:true,date:result.binding.date,spendWon:result.spendWon,observedAtMs:result.observedAtMs,status:'under_budget'};}});
  const profilePreflightHttp=createAutobidProfilePreflightHttp({...dependencies,enabled:observedRankExecutionEnabled,preflight:profilePreflight,now});
  const profileExecutionHttp=withStartTiming(createAutobidProfileExecutionHttp({...dependencies,enabled:observedRankExecutionEnabled,start:profileStart,now}));
  const guardedStart=async input=>{
    if(input.action==='start_saved'&&!rulePreparationEnabled)return null;
    if(advertisingProfilesEnabled){
      // Named keyword profiles must not silently fall back to the old product
      // average-position estimate. Rank observation is a separate capability.
      if(input.action==='start_saved'&&!await prepareReportTarget(input))return null;
      const target=await store.resolveBudgetTarget(input);if(!target)return null;
      const result=await profilesStore.call({actor:input.actor,input:{action:'overview',connectionId:input.connectionId}});
      if(result?.ok!==true)return null;
      if(result.items.some(p=>p.groupId===target.groupId))return {error:'actual_rank_verification_required'};
    }
    return input.action==='start_saved'?startSaved(input):controlStore.control(input);
  };
  const executionControl=createAutobidExecutionControlHttp({...dependencies,enabled:executionControlEnabled,timeoutMs:40000,now,store:{control:input=>['start_saved','start'].includes(input.action)?guardedStart(input):controlStore.control(input)}});
  const rulePreparation=createAutobidRulePreparationHttp({...dependencies,enabled:rulePreparationEnabled,now,store:preparationStore,readObservation:readPreparation});
  const periodic=createAutobidPeriodicCollection({enabled:performanceCollectionEnabled,verifySession,now,
    ...(dailyBudgetEnabled?{checkBudget:input=>budgetMonitor.check(input)}:{}),
    listTargets:input=>store.listCollectionTargets(input),isDue:input=>store.collectionDue(input),collect:collection.collect,
    acquireLease:async({signal})=>{
      const db=await pool.connect();let locked=false,released=false;
      const finish=error=>{if(!released){released=true;db.release(error);}};
      try{
        if(signal.aborted){finish();return null;}
        locked=(await db.query({text:"SELECT pg_try_advisory_lock(hashtextextended('kitsnode-performance-collection-v1',0)) AS locked",query_timeout:5000})).rows[0]?.locked===true;
        if(!locked){finish();return null;}
        const release=async()=>{let safe=false;try{safe=(await db.query({text:"SELECT pg_advisory_unlock(hashtextextended('kitsnode-performance-collection-v1',0)) AS released",query_timeout:5000})).rows[0]?.released===true;}finally{finish(safe?undefined:Error('collection_lease_unconfirmed'));}};
        if(signal.aborted){await release();return null;}return {release};
      }catch{finish(Error('collection_lease_unconfirmed'));return null;}
    },
    refreshTarget:async({actor,target,token,signal})=>{
      const verify=async supplied=>{const current=await verifySession(supplied);return current&&['id','sessionId','expiresAtMs','generation'].every(key=>current[key]===actor[key])?current:null;};
      let rateLimited=false,accessDenied=false;
      const transport=async(...args)=>{const response=await fetcher(...args);if(response?.status===429)rateLimited=true;if(response?.status===401||response?.status===403)accessDenied=true;return response;};
      const catalog=createAutobidDelegatedNaverCatalog({enabled:true,verifySession:verify,
        authorize:input=>store.authorize({...input,expiresAtMs:actor.expiresAtMs}),resolveConnection:binding=>store.resolveConnection(binding,{actor}),getOperatorCredentials,fetcher:transport,now,
        onProductsVerified:async value=>!signal.aborted&&await store.recordCatalogTargets({...value,actor:{...actor},verifiedUntil:new Date(now()+300000).toISOString()})===true});
      const result=await catalog(token,{action:'products',connectionId:target.connectionId,campaignId:target.campaignId,groupId:target.groupId},{signal});
      if(accessDenied)return {reason:'access_denied'};
      if(rateLimited)return {reason:'rate_limited'};
      if(result?.ok!==true||!result.items.some(row=>row.id===target.productId)||signal.aborted)return false;
      const current=await store.resolveReportTarget({actor,connectionId:target.connectionId,productId:target.productId});
      return current&&['ownerId','connectionId','customerId','adAccountId','connectionRevision','delegationGeneration','authorityGeneration','productId','campaignId','groupId'].every(key=>current[key]===target[key]);
    }});
  const periodicHttp=createAutobidPeriodicCollectionHttp({...dependencies,enabled:performanceCollectionEnabled,collector:periodic});
  // Validate all static service dependencies synchronously, before a listener.
  createAutobidAdminService({...dependencies,trustedAdminActorId,administratorState:store.administratorState,
    authorize:store.authorize,resolveConnection:store.resolveConnection,getOperatorCredentials,fetcher,now});
  const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','access-control-allow-origin':origin,vary:'Origin'};
  const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers});
  const handle=async request=>{
    let target;try{target=new URL(request.url);}catch{return reply(404,{ok:false});}
    if(target.search||target.hash)return reply(404,{ok:false});
    if(target.pathname==='/api/autobid-keyword-performance')return keywordPerformance(request);
    if(target.pathname==='/api/autobid-cross-exclusions')return crossHttp(request);
    if(target.pathname==='/api/autobid-rank-observations')return rankSourceHttp(request);
    if(target.pathname==='/api/autobid-campaign-budget')return campaignBudgetHttp(request);
    if(target.pathname==='/api/admin/connections')return managedConnections(request);
    if(target.pathname==='/api/advertiser-requests')return requests(request);
    if(target.pathname==='/api/autobid-product-drafts')return drafts(request);
    if(target.pathname==='/api/autobid-supervision-documents')return supervisionDocuments(request);
    if(target.pathname==='/api/autobid-advertising-profiles')return profiles(request);
    if(target.pathname==='/api/autobid-profile-preflight')return profilePreflightHttp(request);
    if(target.pathname==='/api/autobid-profile-execution')return profileExecutionHttp(request);
    if(target.pathname==='/api/autobid-group-advertising')return groupAdvertisingHttp(request);
    if(target.pathname==='/api/autobid-campaign-advertising')return campaignAdvertisingHttp(request);
    if(target.pathname==='/api/autobid-product-observation')return productObservationHttp(request);
    if(target.pathname==='/api/autobid-target-refresh')return exactTargetRefreshHttp(request);
    if(target.pathname==='/api/admin/performance-report')return reports(request);
    if(target.pathname==='/api/admin/performance-report-verify')return verifyReport(request);
    if(target.pathname==='/api/admin/performance-collection')return periodicHttp(request);
    if(target.pathname==='/api/admin/daily-budget')return budgetHttp(request);
    if(target.pathname==='/api/admin/rule-preparation')return rulePreparation(request);
    if(target.pathname==='/api/admin/execution-control')return executionControl(request);
    if(target.pathname==='/api/admin/execution-host')return executionHost(request);
    if(['/api/admin/session','/api/admin/catalog'].includes(target.pathname)) {
      let actor;
      const verify=async token=>{const value=await verifySession(token);actor=value?{...value}:null;return value;};
      const service=createAutobidAdminService({...dependencies,trustedAdminActorId,verifySession:verify,
        administratorState:store.administratorState,authorize:input=>store.authorize({...input,expiresAtMs:actor?.expiresAtMs}),
        resolveConnection:binding=>store.resolveConnection(binding,{actor}),getOperatorCredentials,fetcher,now,
        onProductsVerified:async value=>await store.recordCatalogTargets({...value,actor:{...actor},verifiedUntil:new Date(now()+300000).toISOString()})===true});
      return service(request);
    }
    if(target.pathname!=='/api/advertiser-accounts')return reply(404,{ok:false});
    if(request.headers.get('origin')!==origin)return reply(403,{ok:false});
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type'}});
    if(request.method!=='POST')return reply(405,{ok:false});
    const token=/^Bearer ([A-Za-z0-9._-]{1,8192})$/.exec(request.headers.get('authorization')||'')?.[1];
    if(!token)return reply(401,{ok:false});
    if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return reply(400,{ok:false});
    let body;try{body=await readStrictRequestJson(request,2048);}catch{return reply(400,{ok:false});}
    if(!exact(body,['action','cursor'])||body.action!=='list'||body.cursor!==null)return reply(400,{ok:false});
    try{
      const actor=await verifySession(token);if(!actor)return reply(401,{ok:false});
      if(await store.allowRequest(actor.id)!==true)return reply(429,{ok:false});
      const before=await store.administratorState({actorId:actor.id,sessionId:actor.sessionId});
      const rows=await store.listConnections({actor,accessibleOnly:true,includeExpiredMetadata:true});if(rows?.ok!==true||!Array.isArray(rows.items))return reply(409,{ok:false});
      const latest=await store.listConnections({actor,accessibleOnly:true,includeExpiredMetadata:true});
      if(latest?.ok!==true||JSON.stringify(latest.items)!==JSON.stringify(rows.items))return reply(409,{ok:false});
      const current=await verifySession(token),after=await store.administratorState({actorId:actor.id,sessionId:actor.sessionId});
      const finalTime=now();
      if(!current||!Number.isSafeInteger(finalTime)||finalTime>=current.expiresAtMs||current.id!==actor.id||current.sessionId!==actor.sessionId||before?.active!==true||after?.active!==true||before.generation!==after.generation)return reply(401,{ok:false});
      // Account labels remain available for explicit renewal review. Actual
      // catalog, document, rule and worker authority still checks live expiry.
      const items=rows.items.filter(row=>row.active===true&&row.read_allowed===true&&Number.isFinite(Date.parse(row.delegation_expires_at)))
        .map(row=>({connectionId:row.id,adAccountId:String(row.ad_account_id),customerId:String(row.customer_id),accountSuffix:String(row.ad_account_id).padStart(4,'0').slice(-4),...(Date.parse(row.delegation_expires_at)<=finalTime?{delegationExpired:true}:{})}));
      if(items.length>100||items.some(row=>!uuid(row.connectionId)))return reply(409,{ok:false});
      return reply(200,{ok:true,items,nextCursor:null});
    }catch{return reply(503,{ok:false});}
  };
  handle.close=()=>periodic.close();
  return handle;
}
