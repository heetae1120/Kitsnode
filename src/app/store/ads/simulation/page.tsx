import {RetiredTool} from '@/components/retired-tool';
import {ShoppingPilotSimulationPanel} from '@/components/store/shopping-pilot-simulation-panel';
export const metadata={title:'KITSNODE',robots:{index:false,follow:false}};
// Build-time presentation gate only. Catalog authentication and ownership are
// enforced by the existing server; this flag must never authorize requests.
export default function ShoppingSimulationPage(){return process.env.NEXT_PUBLIC_SHOPPING_PILOT_SIMULATION_PAGE_ENABLED==='true'?<ShoppingPilotSimulationPanel/>:<RetiredTool/>;}
