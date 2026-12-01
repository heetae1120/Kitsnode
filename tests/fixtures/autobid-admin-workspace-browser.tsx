import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AutobidAdminWorkspaceCandidate, type WorkspaceAdvertiser} from '../../src/components/agency/autobid-admin-workspace-candidate';

function Panel({advertiser}: {advertiser: WorkspaceAdvertiser}) {
  const [note, setNote] = useState('');
  return <div><p>격리 패널: {advertiser.id}</p><label>임시 메모 <input value={note} onChange={event => setNote(event.target.value)}/></label></div>;
}

createRoot(document.getElementById('root')!).render(<AutobidAdminWorkspaceCandidate enabled advertisers={[
  {id:'first', name:'광고주 가', account:'계정 가'},
  {id:'second', name:'광고주 나', account:'계정 나'},
]} panels={{analysis:Panel, bidding:Panel}}/>);
