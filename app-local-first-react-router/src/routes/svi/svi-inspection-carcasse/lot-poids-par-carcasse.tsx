import type { Carcasse } from '@prisma/client';
import { Input } from '@app/components/Input';

// Décision prise en lot : chaque carcasse garde son propre poids
export function LotPoidsParCarcasse({
  label,
  carcasses,
  values,
  onChange,
}: {
  label: string;
  carcasses: Array<Carcasse>;
  values: Record<string, number | null>;
  onChange: (zacharieCarcasseId: string, value: number | null) => void;
}) {
  return (
    <fieldset className="fr-fieldset">
      <legend className="fr-fieldset__legend fr-text--regular">{label}</legend>
      <p className="fr-hint-text fr-mb-2w w-full">En kg, facultatif, carcasse par carcasse</p>
      <div className="grid w-full grid-cols-1 gap-x-4 md:grid-cols-3">
        {carcasses.map((carcasse) => (
          <Input
            key={carcasse.zacharie_carcasse_id}
            label={carcasse.numero_bracelet}
            nativeInputProps={{
              type: 'number',
              min: 0,
              value: values[carcasse.zacharie_carcasse_id] || '',
              onChange: (e) => {
                onChange(carcasse.zacharie_carcasse_id, e.target.value ? Number(e.target.value) : null);
              },
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}
