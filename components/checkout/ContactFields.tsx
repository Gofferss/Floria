import { FormField } from "@/components/ui/FormField";
import { inputClass } from "@/components/ui/input-styles";
import { CONTACT_WAYS, type ContactWay } from "@/lib/checkout";
import { formatRussianPhoneInput } from "@/lib/phone-mask";

type ContactFieldsProps = {
  name: string;
  phone: string;
  email: string;
  onNameChange: (value: string) => void;
  onPhoneChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  contactVia: ContactWay;
  onContactViaChange: (value: ContactWay) => void;
  contactRequest: boolean;
  onContactRequestChange: (value: boolean) => void;
  /** Зачем студия свяжется: зависит от того, есть ли оплата на сайте. */
  contactHint: string;
  errors: { name?: string; phone?: string; email?: string };
};

export function ContactFields({
  name,
  phone,
  email,
  onNameChange,
  onPhoneChange,
  onEmailChange,
  contactVia,
  onContactViaChange,
  contactRequest,
  onContactRequestChange,
  contactHint,
  errors,
}: ContactFieldsProps) {
  return (
    <section>
      <h2 className="font-display text-lg font-semibold text-ink">Контакты заказчика</h2>
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Имя" htmlFor="customerName" required error={errors.name}>
          <input
            id="customerName"
            type="text"
            autoComplete="name"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="Как к вам обращаться"
            className={inputClass(!!errors.name)}
          />
        </FormField>
        <FormField label="Телефон" htmlFor="customerPhone" required error={errors.phone}>
          <input
            id="customerPhone"
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => onPhoneChange(formatRussianPhoneInput(e.target.value))}
            placeholder="+7 (___) ___-__-__"
            className={inputClass(!!errors.phone)}
          />
        </FormField>
      </div>

      {/*
        Почта обязательна с появлением онлайн-оплаты: по 54-ФЗ на неё
        уходит фискальный чек, который выбивает оператор фискальных данных
        через платёжный шлюз. Без адреса чек всё равно будет создан, но
        придёт не покупателю, а на адрес студии из настроек эквайринга —
        то есть человек останется без документа о покупке.

        Подпись под полем объясняет это прямо: поле, которое просит данные
        без причины, люди заполняют неохотно и неверно.
      */}
      <div className="mt-4">
        <FormField label="Электронная почта" htmlFor="customerEmail" required error={errors.email}>
          <input
            id="customerEmail"
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => onEmailChange(e.target.value)}
            placeholder="name@example.com"
            className={inputClass(!!errors.email)}
          />
        </FormField>
        <p className="mt-1.5 font-body text-xs leading-relaxed text-ink/50">
          Пришлём на неё кассовый чек после оплаты. Рекламой не беспокоим.
        </p>
      </div>

      {/* Бот есть не у всех: человек сам говорит, куда ему звонить или писать. */}
      <fieldset className="mt-6">
        <legend className="font-display text-sm font-medium text-ink">Как с вами связаться</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {CONTACT_WAYS.map((way) => (
            <label
              key={way.id}
              className={`cursor-pointer rounded-full border px-5 py-2.5 font-body text-sm transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold-400 ${
                contactVia === way.id
                  ? "border-lavender-600 bg-lavender-600 text-white"
                  : "border-lavender-200 bg-white text-ink/75 hover:border-gold-400"
              }`}
            >
              <input
                type="radio"
                name="contactVia"
                value={way.id}
                checked={contactVia === way.id}
                onChange={() => onContactViaChange(way.id)}
                className="sr-only"
              />
              {way.label}
            </label>
          ))}
        </div>
        <p className="mt-2 font-body text-xs leading-relaxed text-ink/50">{contactHint}</p>
        <label className="mt-3 flex cursor-pointer items-start gap-2.5 font-body text-sm text-ink/75">
          <input
            type="checkbox"
            checked={contactRequest}
            onChange={(e) => onContactRequestChange(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-lavender-300 accent-gold-500"
          />
          Хочу уточнить букет с флористом: цвет, состав или размер
        </label>
      </fieldset>
    </section>
  );
}
