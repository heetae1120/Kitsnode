"use client";
import {usePathname} from "next/navigation";
import type {ReactNode} from "react";

// Credentials are never entered on a page with analytics or editor bridges mounted.
export function PublicSiteExtensions({children}:{children:ReactNode}){
 const path=usePathname()?.replace(/\/+$/,"");
 if(!path||path.endsWith("/account/temporary-password"))return null;
 return children;
}
