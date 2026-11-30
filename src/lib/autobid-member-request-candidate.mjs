// Bind a loaded draft to the member who loaded it. Server authorization remains required.
export async function postMemberMock({auth, endpoint, body, expectedUser, fetcher=fetch}) {
 const before=(await auth?.auth.getSession())?.data.session;
 const token=before?.access_token, user=before?.user?.id;
 if(!token||!user)throw Error('login_required');
 if(expectedUser && expectedUser!==user)throw Error('session_changed');
 const response=await fetcher(endpoint,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error'});
 const after=(await auth?.auth.getSession())?.data.session;
 if(after?.user?.id!==user)throw Error('session_changed');
 if(!response.ok)throw Error('unavailable');
 const data=await response.json();
 if(data.ok!==true||data.mode!=='shadow'||data.execution!=='disabled')throw Error('invalid_response');
 return {data,user};
}
