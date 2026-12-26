export interface ChoiceCard<Value extends string> {
  readonly value: Value
  readonly title: string
  readonly text: string
}

export interface ChoiceCardsProps<Value extends string> {
  readonly label: string
  readonly name: string
  readonly value: Value
  readonly choices: ReadonlyArray<ChoiceCard<Value>>
  readonly change: (value: Value) => void
  readonly className?: string
}

/** Two or three choices that each need a line of explanation. */
export const ChoiceCards = <Value extends string>({ label, name, value, choices, change, className }: ChoiceCardsProps<Value>) => (
  <fieldset className={className ?? "grid gap-3"}>
    <legend className="sr-only">{label}</legend>
    {choices.map((choice) => (
      <label
        key={choice.value}
        className="flex cursor-pointer gap-3 rounded-xl border p-4 has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
      >
        <input type="radio" name={name} value={choice.value} checked={choice.value === value} onChange={() => change(choice.value)} className="mt-1 accent-primary" />
        <span>
          <span className="block font-medium">{choice.title}</span>
          <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">{choice.text}</span>
        </span>
      </label>
    ))}
  </fieldset>
)
