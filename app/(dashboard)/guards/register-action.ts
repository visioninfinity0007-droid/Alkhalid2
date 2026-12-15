'use server';
import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

export async function deleteUnlinkedGuard(form: FormData) {
  if (process.env.AKSS_GUARD_MISTAKE_REMOVAL_ENABLED !== 'true') throw new Error('Permanent deletion is not enabled.');
  const client = createClient();
  const {data:{user}} = await client.auth.getUser();
  if (!user) throw new Error('Sign in first.');
  const {data:profile} = await (client as any).from('profiles').select('role,is_active,company_id').eq('id',user.id).maybeSingle();
  if (!profile?.is_active || profile.company_id !== 'akss' || profile.role !== 'super_admin') throw new Error('Super admin required.');
  const id = String(form.get('guard_id'));
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid guard.');
  const path = '/guards/'+id;
  const {data, error} = await (client as any).rpc('delete_unlinked_guard_mistake', {
    p_guard:id, p_revision:form.get('revision'), p_confirmation:form.get('confirm'), p_reason:form.get('reason')
  });
  if (error || data !== id) {
    const message = error?.code === 'PGRST202' ? 'Deletion is unavailable until the database update is installed.'
      : error?.code === '23503' ? 'This profile has linked records or history and cannot be deleted.'
      : 'Deletion refused. Refresh the profile, check the confirmation and reason, and verify this is an unused entry.';
    redirect(path+'?error='+encodeURIComponent(message));
  }
  for (const route of [path,'/guards','/people/enrollment','/guards/enrollment-review']) revalidatePath(route);
  redirect('/people/enrollment?notice=Mistaken+profile+permanently+deleted');
}
