import { supabase, supabaseConfigurationError } from './supabaseClient.js';

window.pmSupabaseClient = supabase;
window.pmSupabaseConfigurationError = supabaseConfigurationError;

if (supabase) {
  supabase.auth.getSession().then(({ data, error }) => {
    if (error) {
      console.error('Unable to restore the Supabase session.', error);
      return;
    }

    if (data.session) {
      window.location.replace('./property_mgt_system_dahsboard.html');
    }
  }).catch((error) => {
    console.error('Unable to restore the Supabase session.', error);
  });
}
