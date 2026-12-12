
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Replace these with your actual Supabase project details.
const SUPABASE_URL = "https://xdqxoaajpqxfszwujgvn.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_6u5nOAgYpEf953yePhOnCQ_jfc2kAUX";

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_ANON_KEY
);
