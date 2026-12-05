/**
 * Data setup: the structure of the records — attributes, option sets, person types (with their
 * profile) and forms. Changing it needs the "records.setup" permission.
 */
import { useSearchParams } from 'react-router-dom';
import { EmptyState, PageTitle } from '../components/ui';
import { useAT } from '../i18n';
import { AttributesTab } from './AttributesTab';
import { FormsTab } from './FormsTab';
import { OptionSetsTab } from './OptionSetsTab';
import { PersonTypesTab } from './PersonTypesTab';
import { useCan } from './permissions';

type Tab = 'attributes' | 'options' | 'types' | 'forms';

export function SetupPage() {
  const at = useAT();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const t = params.get('tab');
  const tab: Tab = t === 'options' || t === 'types' || t === 'forms' ? t : 'attributes';
  if (!can('records.setup')) {
    return <EmptyState icon="fa-solid fa-lock" title={at('You do not have permission to do this.')} />;
  }
  const tabs: { id: Tab; icon: string; label: string }[] = [
    { id: 'attributes', icon: 'fa-solid fa-tag', label: at('Attributes') },
    { id: 'options', icon: 'fa-solid fa-list-ul', label: at('Option sets') },
    { id: 'types', icon: 'fa-solid fa-users', label: at('Person types') },
    { id: 'forms', icon: 'fa-solid fa-table-list', label: at('Forms') },
  ];
  return (
    <>
      <PageTitle
        title={at('Data setup')}
        subtitle={at('Decide what information is collected about students and teachers: the attributes, dropdown lists, profiles and forms.')}
      />
      <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl mb-5 w-fit" role="tablist" aria-label={at('Data setup')}>
        {tabs.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => setParams(x.id === 'attributes' ? {} : { tab: x.id }, { replace: true })}
            className={`px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === x.id ? 'bg-white shadow-sm text-brand-800' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <i className={`${x.icon} mr-1.5`} />
            {x.label}
          </button>
        ))}
      </div>
      {tab === 'attributes' && <AttributesTab />}
      {tab === 'options' && <OptionSetsTab />}
      {tab === 'types' && <PersonTypesTab />}
      {tab === 'forms' && <FormsTab />}
    </>
  );
}
