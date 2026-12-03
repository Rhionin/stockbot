import { createContext, useRef, type ComponentRef, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useDomEvent, webHookProps } from '../theme';

/** What a submit Button runs where there is no browser form to submit. */
export const FormContext = createContext<{ submit: () => void } | null>(null);

export interface FormProps {
  children?: ReactNode;
  /** Runs when the form is submitted: Enter in a field or a submit Button. */
  onSubmit: () => void;
  'aria-label'?: string;
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * A form. On the web it is a real `<form>`, so Enter submits, the browser
 * validates `required` fields, and password managers see a sign-in form. On
 * native a submit Button calls onSubmit through context.
 */
export function Form({ children, onSubmit, 'aria-label': ariaLabel, webHook, style }: FormProps) {
  const host = useRef<ComponentRef<typeof View>>(null);
  useDomEvent(host, 'submit', (event) => {
    event.preventDefault();
    onSubmit();
  });
  return (
    <FormContext.Provider value={{ submit: onSubmit }}>
      <View ref={host} role="form" aria-label={ariaLabel} {...webHookProps(webHook)} style={style}>
        {children}
      </View>
    </FormContext.Provider>
  );
}
