import { useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { router } from "expo-router";
import { AuthHeader } from "../components/auth-header";
import { FieldError } from "../components/field-error";
import { PressableScale } from "../components/pressable-scale";
import { useAuth } from "../context/AuthContext";
import {
  type FieldErrors,
  hasErrors,
  serverFieldErrors,
  validateEmail,
  validateNewPassword,
  validatePersonName,
  validateSchoolId,
} from "../lib/validation";
import { useTheme } from "../context/ThemeContext";
import Animated, { FadeIn } from "react-native-reanimated";
import { KEYBOARD_DISMISS_MODE, useWebKeyboardInset } from "../lib/keyboard";
import { MOTION } from "../lib/motion";
import { COURSE_OPTIONS } from "../lib/courses";
import type { ThemePalette } from "../theme/colors";

// No Registration mockup existed in ui-prototype/ - matches Login's structure
// and the same USTP branding. The course list (lib/courses.ts) was confirmed
// by Jefferson against the official USTP CDO program list.
export default function RegisterScreen() {
  const { colors } = useTheme();
  const styles = createStyles(colors);
  // Web: the iPhone keyboard covers the bottom of the page; shrink the
  // form's visible area by that much so the field being typed in scrolls above it.
  const keyboardInset = useWebKeyboardInset();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [schoolId, setSchoolId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [course, setCourse] = useState(COURSE_OPTIONS[0].value);
  const [errorMessage, setErrorMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCoursePickerOpen, setIsCoursePickerOpen] = useState(false);
  // Data Privacy Act consent, required before a code is sent.
  const [hasConsented, setHasConsented] = useState(false);
  // Step 2: the 6-digit code emailed to the student.
  const [step, setStep] = useState<"details" | "code">("details");
  const [code, setCode] = useState("");
  const [codeInfo, setCodeInfo] = useState("");
  const { register, requestSignupCode } = useAuth();

  // The keyboard's Next key moves through the boxes in order.
  const lastNameRef = useRef<TextInputInstance>(null);
  const schoolIdRef = useRef<TextInputInstance>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);

  const FIELD_RULES: Record<string, (value: string) => string | null> = {
    first_name: (value) => validatePersonName(value, "First name"),
    last_name: (value) => validatePersonName(value, "Last name"),
    school_id: validateSchoolId,
    email: validateEmail,
    password: validateNewPassword,
  };
  // Leaving a box checks it straight away (only once something was typed -
  // an untouched box isn't a mistake yet; Sign Up still checks everything).
  const checkOnLeave = (field: string, value: string) => {
    if (!value.trim()) return;
    setFieldErrors((prev) => ({ ...prev, [field]: FIELD_RULES[field](value) }));
  };
  // While a box shows an error, re-check it as it's corrected, so the error
  // disappears as soon as the value is right.
  const editField = (field: string, setValue: (value: string) => void) => (value: string) => {
    setValue(value);
    if (fieldErrors[field]) setFieldErrors((prev) => ({ ...prev, [field]: FIELD_RULES[field](value) }));
  };

  const selectedCourseLabel = COURSE_OPTIONS.find((option) => option.value === course)?.label;
  const invalid = (field: string) => (fieldErrors[field] ? { borderColor: colors.errorRed } : null);

  const details = () => ({
    first_name: firstName.trim(),
    last_name: lastName.trim(),
    school_id: schoolId.trim(),
    email: email.trim(),
    password,
    course,
    privacy_consent: hasConsented,
  });

  // Step 1: check everything (the server checks the password rules and
  // whether the email or School ID is taken), then email the code.
  const handleRegister = async () => {
    setErrorMessage("");
    const found: FieldErrors = {
      first_name: validatePersonName(firstName, "First name"),
      last_name: validatePersonName(lastName, "Last name"),
      school_id: validateSchoolId(schoolId),
      email: validateEmail(email),
      password: validateNewPassword(password),
    };
    if (!hasConsented) found.privacy_consent = "Please agree to the data privacy notice to continue.";
    setFieldErrors(found);
    if (hasErrors(found)) return;

    setIsSubmitting(true);
    try {
      const data = await requestSignupCode(details());
      setCode(data.dev_code ?? "");
      setCodeInfo(data.message);
      setStep("code");
    } catch (error: any) {
      // Server-only rules (common password, email/ID already taken) land
      // under the field they belong to.
      const { fields, general } = serverFieldErrors(error, "Unable to send the code right now.");
      setFieldErrors(fields);
      setErrorMessage(general ?? "");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Step 2: the code proves the email is real and theirs; then the account
  // is created and they're logged in.
  const handleCreateAccount = async () => {
    setErrorMessage("");
    if (!/^\d{6}$/.test(code.trim())) {
      setFieldErrors({ code: "Enter the 6-digit code from your email." });
      return;
    }
    setIsSubmitting(true);
    try {
      await register({ ...details(), code: code.trim() });
      router.replace("/");
    } catch (error: any) {
      const { fields, general } = serverFieldErrors(error, "Unable to create your account right now.");
      if (fields.code || Object.keys(fields).length === 0) {
        setFieldErrors(fields);
        setErrorMessage(general ?? "");
      } else {
        // A detail changed meanwhile (e.g. the email was taken): back to the form.
        setFieldErrors(fields);
        setStep("details");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.screen, keyboardInset ? { paddingBottom: keyboardInset } : null]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={KEYBOARD_DISMISS_MODE}
        showsVerticalScrollIndicator={false}
      >
        {/* Inside the scroll area, so the header and the form scroll as one
            page and the title never slides under the header. */}
        <AuthHeader />
        {step === "code" ? (
          <View style={styles.sheet}>
            <Text style={styles.heading}>Check your email</Text>
            <Text style={styles.subheading}>{codeInfo || `We sent a 6-digit code to ${email.trim()}.`} Enter it below to finish signing up.</Text>
            <Text style={styles.label}>6-digit code</Text>
            <TextInput
              style={[styles.input, styles.codeInput, invalid("code")]}
              placeholder="123456"
              placeholderTextColor={colors.textMuted}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={6}
              value={code}
              onChangeText={(value) => {
                setCode(value.replace(/[^0-9]/g, ""));
                if (fieldErrors.code) setFieldErrors((prev) => ({ ...prev, code: null }));
              }}
              returnKeyType="done"
              onSubmitEditing={handleCreateAccount}
              accessibilityLabel="6-digit code from your email"
            />
            <FieldError message={fieldErrors.code} />
            {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
            <PressableScale
              style={styles.button}
              onPress={handleCreateAccount}
              disabled={isSubmitting}
              accessibilityRole="button"
              accessibilityLabel="Create account"
              accessibilityState={{ disabled: isSubmitting, busy: isSubmitting }}
            >
              {isSubmitting ? <ActivityIndicator color={colors.white} /> : <Text style={styles.buttonText}>Create Account</Text>}
            </PressableScale>
            <PressableScale onPress={handleRegister} disabled={isSubmitting} accessibilityRole="button" accessibilityLabel="Send a new code" hitSlop={10}>
              <Text style={[styles.signupText, styles.codeLink]}>Didn&apos;t get it? <Text style={styles.signupLink}>Send a new code</Text></Text>
            </PressableScale>
            <PressableScale
              onPress={() => { setStep("details"); setErrorMessage(""); }}
              accessibilityRole="button"
              accessibilityLabel="Change my details"
              hitSlop={10}
            >
              <Text style={styles.signupText}><Text style={styles.signupLink}>Change my details</Text></Text>
            </PressableScale>
          </View>
        ) : (
        <View style={styles.sheet}>
          <Text style={styles.heading}>Sign up</Text>
          <Text style={styles.subheading}>Create your student account</Text>

          <Text style={styles.label}>First name</Text>
          <TextInput
            style={[styles.input, invalid("first_name")]}
            placeholder="Juan"
            placeholderTextColor={colors.textMuted}
            value={firstName}
            onChangeText={editField("first_name", setFirstName)}
            onBlur={() => checkOnLeave("first_name", firstName)}
            maxLength={150}
            autoCapitalize="words"
            autoComplete="given-name"
            textContentType="givenName"
            returnKeyType="next"
            submitBehavior="submit"
            blurOnSubmit={false}
            onSubmitEditing={() => lastNameRef.current?.focus()}
          />
          <FieldError message={fieldErrors.first_name} />

          <Text style={styles.label}>Last name</Text>
          <TextInput
            style={[styles.input, invalid("last_name")]}
            ref={lastNameRef}
            placeholder="Dela Cruz"
            placeholderTextColor={colors.textMuted}
            value={lastName}
            onChangeText={editField("last_name", setLastName)}
            onBlur={() => checkOnLeave("last_name", lastName)}
            maxLength={150}
            autoCapitalize="words"
            autoComplete="family-name"
            textContentType="familyName"
            returnKeyType="next"
            submitBehavior="submit"
            blurOnSubmit={false}
            onSubmitEditing={() => schoolIdRef.current?.focus()}
          />
          <FieldError message={fieldErrors.last_name} />

          <Text style={styles.label}>School ID</Text>
          <TextInput
            style={[styles.input, invalid("school_id")]}
            ref={schoolIdRef}
            placeholder="2023304440"
            placeholderTextColor={colors.textMuted}
            // Number keyboard. The iPhone app uses the one with a number row
            // and a Next key (the plain iPhone number pad has no Next key).
            keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "number-pad"}
            value={schoolId}
            onChangeText={editField("school_id", setSchoolId)}
            onBlur={() => checkOnLeave("school_id", schoolId)}
            maxLength={20}
            autoComplete="off"
            textContentType="none"
            returnKeyType="next"
            submitBehavior="submit"
            blurOnSubmit={false}
            onSubmitEditing={() => emailRef.current?.focus()}
          />
          <FieldError message={fieldErrors.school_id} />

          <Text style={styles.label}>Email</Text>
          <TextInput
            style={[styles.input, invalid("email")]}
            ref={emailRef}
            placeholder="you@gmail.com"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            textContentType="emailAddress"
            value={email}
            onChangeText={editField("email", setEmail)}
            onBlur={() => checkOnLeave("email", email)}
            returnKeyType="next"
            submitBehavior="submit"
            blurOnSubmit={false}
            onSubmitEditing={() => passwordRef.current?.focus()}
          />
          <FieldError message={fieldErrors.email} />

          <Text style={styles.label}>Password</Text>
          <View style={[styles.passwordField, invalid("password")]}>
            <TextInput
              style={styles.passwordInput}
              ref={passwordRef}
              placeholder="••••••••"
              placeholderTextColor={colors.textMuted}
              secureTextEntry={!isPasswordVisible}
              value={password}
              onChangeText={editField("password", setPassword)}
              onBlur={() => checkOnLeave("password", password)}
              // Lets the phone suggest (and save) a strong password.
              autoComplete="new-password"
              textContentType="newPassword"
              passwordRules="minlength: 8; required: lower; required: digit;"
              returnKeyType="done"
            />
            <PressableScale
              onPress={() => setIsPasswordVisible((prev) => !prev)}
              hitSlop={10}
              style={styles.eyeButton}
              accessibilityRole="button"
              accessibilityLabel={isPasswordVisible ? "Hide password" : "Show password"}
            >
              <MaterialIcons
                name={isPasswordVisible ? "visibility-off" : "visibility"}
                size={20}
                color={colors.textMuted}
              />
            </PressableScale>
          </View>
          <FieldError message={fieldErrors.password} />
          {!fieldErrors.password ? (
            <Text style={styles.hint}>
              At least 8 characters, not only numbers. Avoid common passwords (like password123) and anything close to your name or email.
            </Text>
          ) : null}

          <Text style={styles.label}>Course</Text>
          <PressableScale pressedScale={0.98}
            style={styles.pickerWrapper}
            onPress={() => setIsCoursePickerOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`Course: ${selectedCourseLabel}`}
          >
            <Text style={styles.pickerValueText}>{selectedCourseLabel}</Text>
            <MaterialIcons name="expand-more" size={20} color={colors.textMuted} />
          </PressableScale>

          <Modal
            visible={isCoursePickerOpen}
            transparent
            // Quick fade in, closes at once.
            animationType="none"
            onRequestClose={() => setIsCoursePickerOpen(false)}
          >
            <Animated.View entering={FadeIn.duration(MOTION.fast)} style={styles.modalFill}>
            <Pressable style={styles.modalBackdrop} onPress={() => setIsCoursePickerOpen(false)}>
              <View style={styles.modalSheet}>
                <FlatList
                  data={COURSE_OPTIONS}
                  keyExtractor={(option) => option.value}
                  renderItem={({ item }) => (
                    <PressableScale pressedScale={0.98}
                      style={styles.modalOption}
                      onPress={() => {
                        setCourse(item.value);
                        setIsCoursePickerOpen(false);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={item.label}
                    >
                      <Text
                        style={[
                          styles.modalOptionText,
                          item.value === course && styles.modalOptionTextSelected,
                        ]}
                      >
                        {item.label}
                      </Text>
                    </PressableScale>
                  )}
                />
              </View>
            </Pressable>
            </Animated.View>
          </Modal>

          <PressableScale
            style={styles.consentRow}
            onPress={() => {
              setHasConsented((prev) => !prev);
              if (fieldErrors.privacy_consent) setFieldErrors((prev) => ({ ...prev, privacy_consent: null }));
            }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: hasConsented }}
            accessibilityLabel="I agree to the data privacy notice"
          >
            <MaterialIcons
              name={hasConsented ? "check-box" : "check-box-outline-blank"}
              size={22}
              color={fieldErrors.privacy_consent ? colors.errorRed : hasConsented ? colors.accentText : colors.textMuted}
            />
            <Text style={styles.consentText}>
              I agree that ChatDesk stores my name, email, course, School ID, and the questions I send, only to answer my
              concerns, in line with the Data Privacy Act of 2012.
            </Text>
          </PressableScale>
          <FieldError message={fieldErrors.privacy_consent} />

          {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}

          <PressableScale
            style={styles.button}
            onPress={handleRegister}
            disabled={isSubmitting}
            accessibilityRole="button"
            accessibilityLabel="Sign up"
            accessibilityState={{ disabled: isSubmitting, busy: isSubmitting }}
          >
            {isSubmitting ? (
              <ActivityIndicator color={colors.white} />
            ) : (
              <Text style={styles.buttonText}>Send Verification Code</Text>
            )}
          </PressableScale>

          <PressableScale
            onPress={() => router.push("/login")}
            accessibilityRole="button"
            accessibilityLabel="Already have an account? Log in here"
            hitSlop={14}
          >
            <Text style={styles.signupText}>
              Already have an account? <Text style={styles.signupLink}>Log in here</Text>
            </Text>
          </PressableScale>
        </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (colors: ThemePalette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.surface },
    scrollContent: { flexGrow: 1 },
    sheet: {
      flexGrow: 1,
      paddingHorizontal: 28,
      paddingTop: 28,
      paddingBottom: 32,
      // On a computer the form stays a readable width, centered.
      width: "100%",
      maxWidth: 480,
      alignSelf: "center",
    },
    hint: {
      fontSize: 12,
      lineHeight: 17,
      fontFamily: "Montserrat_400Regular",
      color: colors.textMuted,
      marginTop: -10,
      marginBottom: 16,
    },
    consentRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: 8 },
    consentText: {
      flex: 1,
      fontSize: 12,
      lineHeight: 17,
      fontFamily: "Montserrat_400Regular",
      color: colors.textSecondary,
    },
    codeInput: { fontSize: 22, letterSpacing: 8, textAlign: "center" },
    codeLink: { marginBottom: 14 },
    heading: {
      fontSize: 24,
      fontFamily: "PlusJakartaSans_700Bold",
      color: colors.textPrimary,
      marginBottom: 4,
    },
    subheading: {
      fontSize: 14,
      fontFamily: "Montserrat_400Regular",
      color: colors.textSecondary,
      marginBottom: 24,
    },
    label: {
      fontSize: 13,
      fontFamily: "Montserrat_400Regular",
      color: colors.textSecondary,
      marginBottom: 6,
    },
    input: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      paddingHorizontal: 16,
      paddingVertical: 13,
      marginBottom: 16,
      fontSize: 15,
      fontFamily: "Montserrat_400Regular",
      color: colors.textPrimary,
    },
    passwordField: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      paddingHorizontal: 16,
      marginBottom: 16,
    },
    passwordInput: {
      flex: 1,
      paddingVertical: 13,
      fontSize: 15,
      fontFamily: "Montserrat_400Regular",
      color: colors.textPrimary,
    },
    eyeButton: { paddingLeft: 8, paddingVertical: 8 },
    pickerWrapper: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      paddingHorizontal: 16,
      paddingVertical: 13,
      marginBottom: 20,
    },
    pickerValueText: {
      // Long course names (program + major) wrap instead of pushing the arrow off.
      flexShrink: 1,
      marginRight: 8,
      fontSize: 15,
      fontFamily: "Montserrat_400Regular",
      color: colors.textPrimary,
    },
    modalFill: { flex: 1 },
    modalBackdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.4)",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    modalSheet: {
      maxHeight: 360,
      backgroundColor: colors.surface,
      borderRadius: 14,
      paddingVertical: 8,
    },
    modalOption: {
      paddingVertical: 14,
      paddingHorizontal: 20,
    },
    modalOptionText: {
      fontSize: 16,
      fontFamily: "Montserrat_400Regular",
      color: colors.textPrimary,
    },
    modalOptionTextSelected: {
      fontFamily: "Montserrat_700Bold",
      color: colors.accentText,
    },
    button: {
      backgroundColor: colors.accent,
      borderRadius: 14,
      paddingVertical: 15,
      alignItems: "center",
      marginBottom: 20,
    },
    buttonText: { fontSize: 16, fontFamily: "Montserrat_700Bold", color: colors.white },
    signupText: {
      textAlign: "center",
      fontSize: 13,
      fontFamily: "Montserrat_400Regular",
      color: colors.textSecondary,
    },
    signupLink: { fontFamily: "Montserrat_700Bold", color: colors.accentText },
    errorText: {
      color: colors.errorRed,
      fontSize: 13,
      marginBottom: 12,
      textAlign: "center",
    },
  });
