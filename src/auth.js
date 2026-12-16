import { supabase, supabaseConfigurationError } from './supabaseClient.js';

const APPROVED_DOMAINS = new Set([
  'riibuilders.com',
  'riibuilders.com.ph',
  'rmrriibuilders.com',
  'rmrriibuilders.com.ph',
]);

function isApprovedEmail(email) {
  const domain = String(email || '').trim().toLowerCase().split('@').pop();
  return APPROVED_DOMAINS.has(domain);
}

window.pmSupabaseClient = supabase;
window.pmSupabaseConfigurationError = supabaseConfigurationError;
window.pmIsApprovedEmail = isApprovedEmail;

window.pmAuthReady = (async () => {
  if (!supabase) return { supabase: null, error: supabaseConfigurationError };

  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      console.error('Unable to inspect the Supabase session.', sessionError);
      return { supabase, error: '' };
    }

    if (sessionData?.session) {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      const user = userData?.user;

      if (userError || !user) {
        await supabase.auth.signOut().catch(() => {});
        return { supabase, error: '' };
      }

      if (!isApprovedEmail(user.email)) {
        await supabase.auth.signOut().catch(() => {});
        return { supabase, error: '' };
      }

      window.location.replace('./property_mgt_system_dahsboard.html');
    }
  } catch (error) {
    console.error('Unable to restore the Supabase session.', error);
  }

  return { supabase, error: '' };
})();
