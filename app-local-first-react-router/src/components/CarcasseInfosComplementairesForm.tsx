import { useState } from 'react';
import { Select } from '@codegouvfr/react-dsfr/Select';
import { type Carcasse, CarcasseSexe, Prisma } from '@prisma/client';
import { Input } from '@app/components/Input';
import { INFOS_COMPLEMENTAIRES_BORNES, parseDecimal } from '@app/utils/infos-complementaires-carcasse';

type Bornes = (typeof INFOS_COMPLEMENTAIRES_BORNES)[keyof typeof INFOS_COMPLEMENTAIRES_BORNES];

// Saisie libre gardée en local, réalignée sur la carcasse quand celle-ci change (synchro, remise à zéro).
function useFieldText(stored: string) {
  const [text, setText] = useState(stored);
  const [previousStored, setPreviousStored] = useState(stored);
  if (stored !== previousStored) {
    setPreviousStored(stored);
    setText(stored);
  }
  return [text, setText] as const;
}

function HeureInput({
  label,
  name,
  stored,
  onCommit,
}: {
  label: string;
  name: 'heure_mise_a_mort' | 'heure_evisceration';
  stored: string | null;
  onCommit: (value: string | null) => void;
}) {
  const [text, setText] = useFieldText(stored ?? '');
  return (
    <Input
      label={label}
      className="mb-0!"
      nativeInputProps={{
        type: 'time',
        name,
        value: text,
        onChange: (e) => setText(e.currentTarget.value),
        onBlur: (e) => {
          const next = e.currentTarget.value || null;
          if (next !== (stored ?? null)) onCommit(next);
        },
      }}
    />
  );
}

function DecimalInput({
  label,
  name,
  stored,
  bornes,
  onCommit,
}: {
  label: string;
  name: 'examinateur_poids' | 'examinateur_temperature';
  stored: number | null;
  bornes: Bornes;
  onCommit: (value: number | null) => void;
}) {
  const [text, setText] = useFieldText(stored == null ? '' : String(stored).replace('.', ','));
  const [error, setError] = useState<string | null>(null);
  return (
    <Input
      label={label}
      className="mb-0!"
      state={error ? 'error' : 'default'}
      stateRelatedMessage={error ?? ''}
      nativeInputProps={{
        type: 'text',
        inputMode: 'decimal',
        name,
        value: text,
        onChange: (e) => setText(e.currentTarget.value),
        onBlur: (e) => {
          const parsed = parseDecimal(e.currentTarget.value, bornes);
          if ('error' in parsed) {
            setError(parsed.error);
            return;
          }
          setError(null);
          if (parsed.value !== (stored ?? null)) onCommit(parsed.value);
        },
      }}
    />
  );
}

export default function CarcasseInfosComplementairesForm({
  carcasse,
  onChange,
}: {
  carcasse: Carcasse;
  onChange: (partial: Partial<Carcasse>) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <HeureInput
        label="Heure de tir"
        name={Prisma.CarcasseScalarFieldEnum.heure_mise_a_mort}
        stored={carcasse.heure_mise_a_mort}
        onCommit={(heure_mise_a_mort) => onChange({ heure_mise_a_mort })}
      />
      <HeureInput
        label="Heure d'éviscération"
        name={Prisma.CarcasseScalarFieldEnum.heure_evisceration}
        stored={carcasse.heure_evisceration}
        onCommit={(heure_evisceration) => onChange({ heure_evisceration })}
      />
      <Select
        label="Sexe"
        className="mb-0!"
        nativeSelectProps={{
          name: Prisma.CarcasseScalarFieldEnum.examinateur_sexe,
          value: carcasse.examinateur_sexe ?? '',
          onChange: (e) => {
            const next = (e.currentTarget.value || null) as CarcasseSexe | null;
            if (next !== (carcasse.examinateur_sexe ?? null)) onChange({ examinateur_sexe: next });
          },
        }}
      >
        <option value="" />
        <option value={CarcasseSexe.MALE}>Mâle</option>
        <option value={CarcasseSexe.FEMELLE}>Femelle</option>
      </Select>
      <DecimalInput
        label="Poids (kg)"
        name={Prisma.CarcasseScalarFieldEnum.examinateur_poids}
        stored={carcasse.examinateur_poids}
        bornes={INFOS_COMPLEMENTAIRES_BORNES.poids}
        onCommit={(examinateur_poids) => onChange({ examinateur_poids })}
      />
      <DecimalInput
        label="Température (°C)"
        name={Prisma.CarcasseScalarFieldEnum.examinateur_temperature}
        stored={carcasse.examinateur_temperature}
        bornes={INFOS_COMPLEMENTAIRES_BORNES.temperature}
        onCommit={(examinateur_temperature) => onChange({ examinateur_temperature })}
      />
    </div>
  );
}
